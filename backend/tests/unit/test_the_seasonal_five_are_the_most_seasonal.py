"""The seasonal patterns card shows the five most seasonal products, ranked.

The products reach the analysis in the order the database grouped them, which
is no order at all. The list is ranked before it is cut: the highest
seasonality score first, a product whose season has no off-season to measure
against (no score) last, and a tie in the order of the names.
"""

from datetime import date
from decimal import Decimal

from app.modules.stats._purchase_analysis import analyze_seasonality


def _bought(*months: int) -> dict:
    return {
        'purchases': [date(2026, month, 1 + n) for n, month in enumerate(months)],
        'total_quantity': Decimal('10'),
        'total_price': Decimal('120'),
    }


# March is the busiest month; the score is its purchases against the average of the
# other months with purchases.
WEAK = _bought(3, 3, 3, 5, 5)  # 3 against 2
STRONG = _bought(3, 3, 3, 5, 7)  # 3 against 1
STRONGER = _bought(3, 3, 3, 3, 3, 3, 5, 7)  # 6 against 1
ONE_MONTH = _bought(3, 3, 3, 3)  # nothing to measure against: no score


def test_the_card_ranks_by_score_then_name_before_it_cuts_at_five() -> None:
    seasonal = analyze_seasonality(
        {
            'zucchini': WEAK,
            'Apricots': ONE_MONTH,
            'melon': STRONG,
            'Banana': STRONG,
            'Cherries': STRONGER,
            'apples': WEAK,
        }
    )

    assert [(p['name'], p['seasonality_score']) for p in seasonal] == [
        ('Cherries', 5.0),
        ('Banana', 2.0),
        ('melon', 2.0),
        ('apples', 0.5),
        ('zucchini', 0.5),
    ]


def test_a_product_with_no_score_still_ranks_below_those_with_one() -> None:
    seasonal = analyze_seasonality({'Apricots': ONE_MONTH, 'Banana': WEAK})

    assert [(p['name'], p['seasonality_score']) for p in seasonal] == [
        ('Banana', 0.5),
        ('Apricots', None),
    ]


def test_month_quantity_and_spend_describe_the_busiest_month() -> None:
    (season,) = analyze_seasonality({'Plums': _bought(1, 1, 2, 2, 2, 2, 4, 4)})

    assert (season['peak_month'], season['peak_months']) == ('02', ['02'])
    assert season['peak_quantity'] == 5.0
    assert season['avg_monthly_spend_peak'] == 60.0
    assert season['avg_monthly_spend_off_season'] == 30.0
    assert season['seasonality_score'] == 1.0


def test_a_staple_with_a_cut_off_month_ranks_below_a_real_season() -> None:
    staple = _bought(1, *[2] * 4, *[3] * 4, *[4] * 5, *[5] * 4, *[6] * 4, *[7] * 4)

    seasonal = analyze_seasonality({'Milk': staple, 'Plums': STRONG})

    assert [(p['name'], p['seasonality_score']) for p in seasonal] == [
        ('Plums', 2.0),
        ('Milk', 0.43),
    ]


def test_a_product_bought_equally_every_month_has_no_season() -> None:
    assert analyze_seasonality({'Milk': _bought(3, 3, 3, 5, 5, 5)}) == []


def test_a_season_does_not_need_a_price() -> None:
    (season,) = analyze_seasonality({'Plums': {**STRONG, 'total_price': Decimal(0)}})

    assert season['seasonality_score'] == 2.0
