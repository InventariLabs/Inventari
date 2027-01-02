"""Pure analysis helpers for purchase pattern detection (no DB access).

The sums arrive from SQL as ``Decimal`` and stay so until the last step: every figure
leaves through ``rounded``, which rounds half away from zero like every document line
and cost layer. Rounding a float instead loses a cent on exactly the halves (2.275 sits
a hair under the half in binary).
"""

from decimal import Decimal
from typing import Any

from app.core.money import quantise

ZERO = Decimal('0')
#: The analysis window is about six months; annualised savings scale by this.
ANNUALISATION = Decimal(365) / Decimal(180)
BULK_PRICE_SHARE = Decimal('0.85')
BULK_SAVINGS_SHARE = Decimal('0.15')


def rounded(value: Decimal | float, places: int = 2) -> float:
    """A figure for the report: rounded half away from zero, then a float."""
    return float(quantise(Decimal(str(value)), places))


def analyze_seasonality(
    product_purchases: dict[str, Any],
) -> list[dict[str, Any]]:
    seasonal: list[dict[str, Any]] = []

    for product_name, data in product_purchases.items():
        if len(data['purchases']) >= 4:
            monthly_counts: dict[str, int] = {}
            for purchase_date in data['purchases']:
                month_key = purchase_date.strftime('%m')
                monthly_counts[month_key] = monthly_counts.get(month_key, 0) + 1

            # The dates are sorted, so the earliest of equally busy months wins.
            peak_month = max(monthly_counts, key=monthly_counts.__getitem__)
            peak_count = monthly_counts[peak_month]
            if peak_count >= 3:
                bought = len(data['purchases'])
                off_count = bought - peak_count
                off_months = len(monthly_counts) - 1

                # Every month equally busy: none of them is a season.
                if off_months and peak_count * off_months == off_count:
                    continue

                total_qty: Decimal = data.get('total_quantity', ZERO)
                avg_quantity = (
                    rounded(total_qty / len(monthly_counts)) if total_qty else 0.0
                )
                peak_qty = (
                    rounded(total_qty * peak_count / bought) if total_qty else 0.0
                )
                # Records whose quantity sums to zero have purchase dates but no peak,
                # so there is no season to list.
                if not peak_qty:
                    continue

                # Only the product's total spend is known, so each month gets the share
                # its purchases are of all of them.
                avg_peak = data['total_price'] * peak_count / bought
                avg_off = (
                    data['total_price'] * off_count / bought / off_months
                    if off_months
                    else ZERO
                )
                # How many more purchases the peak month has than the average of the
                # other months with purchases. With one month of history there is
                # nothing to measure against: the score is None, not 100%.
                seasonality_score = (
                    rounded(Decimal(peak_count * off_months) / off_count - 1)
                    if off_months
                    else None
                )

                mixed = data.get('mixed_units', False)
                seasonal.append(
                    {
                        'name': product_name,
                        'peak_months': [peak_month],
                        'avg_monthly_spend_peak': rounded(avg_peak),
                        'avg_monthly_spend_off_season': rounded(avg_off),
                        'peak_month': peak_month,
                        'peak_quantity': None if mixed else peak_qty,
                        'average_quantity': None if mixed else avg_quantity,
                        'unit': data.get('unit'),
                        'seasonality_score': seasonality_score,
                    }
                )

    # The products arrive in no order, so they are ranked before the cut: the most
    # seasonal first, those with no score last, a tie by name.
    return sorted(
        seasonal,
        key=lambda x: (
            x['seasonality_score'] is None,
            -(x['seasonality_score'] or 0),
            x['name'].casefold(),
            x['name'],
        ),
    )[:5]


def find_bulk_opportunities(
    product_purchases: dict[str, Any],
) -> list[dict[str, Any]]:
    opportunities: list[dict[str, Any]] = []

    for product_name, data in product_purchases.items():
        if len(data['purchases']) >= 3 and data['total_quantity'] > 0:
            avg_quantity = data['total_quantity'] / len(data['purchases'])
            avg_price_per_unit = data['total_price'] / data['total_quantity']

            if avg_quantity < Decimal('0.5') and avg_price_per_unit > 20:
                avg_unit_price = (
                    data['total_price'] / len(data['purchases'])
                    if data['purchases']
                    else ZERO
                )
                opportunities.append(
                    {
                        'product': product_name,
                        'brand': data.get('brand') or None,
                        'current_avg_purchase_kg': rounded(avg_quantity),
                        'current_price_per_kg': rounded(avg_price_per_unit),
                        'unit_price_current': rounded(avg_unit_price),
                        'bulk_option_kg': rounded(avg_quantity * 2),
                        'bulk_price_per_kg': rounded(
                            avg_price_per_unit * BULK_PRICE_SHARE
                        ),
                        'potential_annual_savings': rounded(
                            data['total_price'] * ANNUALISATION * BULK_SAVINGS_SHARE
                        ),
                    }
                )

    return sorted(
        opportunities,
        key=lambda x: (
            -x['potential_annual_savings'],
            x['product'].casefold(),
            x['product'],
        ),
    )[:5]


def parse_product_purchases(
    rows: Any,
    top_up_dates: dict[str, list[Any]] | None = None,
    uom_symbols: dict[Any, str] | None = None,
) -> dict[str, Any]:
    """Convert aggregated purchase rows into the product_purchases dict shape.

    ``purchase_dates`` holds the births inside the window; *top_up_dates*, keyed by
    name, the deliveries added onto records already standing. A product's purchase dates
    are both together.
    """
    product_purchases: dict[str, Any] = {}
    for row in rows:
        key = row.name
        dates = list(row.purchase_dates or [])
        dates.extend((top_up_dates or {}).get(key, []))
        units = {(uom_symbols or {}).get(uom_id) for uom_id in row.uom_ids}
        product_purchases[key] = {
            # A name bought in kilograms and in pieces has a sum in neither.
            'unit': next(iter(units)) if len(units) == 1 else None,
            'mixed_units': len(units) > 1,
            'brand': row.brand,
            'purchases': sorted(
                [dt.date() if hasattr(dt, 'date') else dt for dt in dates]
            ),
            'total_quantity': Decimal(row.total_quantity or 0),
            'total_price': Decimal(row.total_price or 0),
            'category': row.category,
            'category_code': row.category_code,
        }
    return product_purchases
