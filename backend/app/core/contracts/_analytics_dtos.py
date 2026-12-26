"""Analytics read-model DTOs for the CoreAPI queries layer.

Domain-neutral aggregates exposed via ``core_api.queries``. Their field names are the
public JSON contract of the stats API.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field


# --------------------------------------------------------------------------- #
# Low stock
# --------------------------------------------------------------------------- #
class LowStockProductDTO(BaseModel):
    """One short product, as a reader would say it: how much, against what."""

    template_id: UUID
    name: str
    #: What stands on the shelves, summed over every record of the product.
    on_hand: float
    minimum: float
    #: A record of the product the reader can open: one on the shelves when there is
    #: one, otherwise the last one it left behind. ``None`` only for a product with no
    #: record.
    item_id: UUID | None = None
    uom_symbol: str | None = None


# --------------------------------------------------------------------------- #
# Overview
# --------------------------------------------------------------------------- #
class OverviewDTO(BaseModel):
    """High-level inventory health snapshot for an organization."""

    total_items: int
    total_locations: int
    expiring_soon: int
    expired: int
    low_stock: int
    #: Summed over the items themselves, so products without a category count.
    total_value: float = 0.0
    #: The part of ``total_value`` that belongs to no record on a shelf: what production
    #: runs under way took and have not put back. Zero when nothing is in progress.
    work_in_progress_value: float = 0.0
    #: False when the value is read off the records and none of them carries a price:
    #: show the value as unknown, not as 0.00.
    value_known: bool = True
    #: Where ``total_value`` came from: the valuation layers, or the price on the
    #: records.
    value_source: str = 'purchase_price'
    #: Rows left out of ``total_value`` because their currency is neither the
    #: organization's nor unstated.
    excluded_other_currency_count: int = 0
    #: Whom ``total_value`` is about: ``organization`` when it comes from the cost
    #: ledger, which knows products and not shelves, or ``locations`` when it was summed
    #: over the records in the locations the counts use. The storage filter applies on
    #: both branches.
    value_scope: str = 'locations'
    #: Receipts on the shelf posted at no cost (nobody priced them). They add nothing to
    #: ``total_value``, so a non-zero count makes it a lower bound.
    unvalued_stock_count: int = 0
    #: Records on the shelves with no price, when the value is read off the records (no
    #: cost ledger). A non-zero count makes it a lower bound.
    unpriced_item_count: int = 0
    #: Whether any record in this organization carries an expiry date. The storage types
    #: declare the other half of the answer; ask both.
    tracks_expiry: bool = False


# --------------------------------------------------------------------------- #
# Per-storage breakdown
# --------------------------------------------------------------------------- #
class StorageStatsDTO(BaseModel):
    """Item counts and expiry aggregates for a single storage location."""

    location_id: UUID
    location_name: str
    location_type: str
    items_count: int
    expiring_soon: int


# --------------------------------------------------------------------------- #
# Per-category breakdown
# --------------------------------------------------------------------------- #
class CategoryStatsDTO(BaseModel):
    """Item counts and stock value aggregated per category."""

    category_id: UUID | None
    category_name: str
    category_code: str | None
    category_icon: str | None
    items_count: int
    total_value: float
    #: Read off the records' own prices: a cost layer carries a product template and no
    #: category.
    value_source: str = 'purchase_price'
    #: Records in this category with no price, which add nothing to ``total_value``.
    unpriced_count: int = 0


# --------------------------------------------------------------------------- #
# Expiry forecast
# --------------------------------------------------------------------------- #
class ExpiryBucketDTO(BaseModel):
    """A single time-bucketed expiry count (e.g. ``Today``, ``This week``)."""

    period: str
    count: int


# --------------------------------------------------------------------------- #
# Recent activity
# --------------------------------------------------------------------------- #
class ActivityDTO(BaseModel):
    """A single recent ItemHistory entry surfaced on the activity feed."""

    id: UUID
    action: str
    item_name: str
    created_at: datetime
    user_name: str | None = None
    details: dict[str, Any] | None = None


# --------------------------------------------------------------------------- #
# Consumption (usage + disposal)
# --------------------------------------------------------------------------- #
class ConsumptionItemDTO(BaseModel):
    """A product ranked by consumed or disposed quantity/value."""

    name: str
    category: str
    #: See ``CategoryCostDTO.category_code``.
    category_code: str | None = None
    quantity: float
    value: float


class CategoryConsumptionDTO(BaseModel):
    """Consumption totals aggregated per category."""

    category: str
    #: See ``CategoryCostDTO.category_code``.
    category_code: str | None = None
    total_quantity: float
    total_value: float


class WastedQuantityDTO(BaseModel):
    """An amount thrown away, in the unit its records are counted in."""

    quantity: float
    unit: str | None = None


class WastedProductDTO(BaseModel):
    """What was thrown away of one product."""

    name: str
    category: str
    #: See ``CategoryCostDTO.category_code``.
    category_code: str | None = None
    #: One amount per unit the product's records are counted in.
    quantities: list[WastedQuantityDTO]
    #: ``None`` where neither the unit nor the product's unit weight says it for all of
    #: the amount.
    weight_kg: float | None = None
    volume_l: float | None = None
    #: What it cost; ``None`` where nobody priced any of it.
    value: float | None = None
    #: The value covers only the priced part of the amount.
    partly_unpriced: bool = False


class WasteReportDTO(BaseModel):
    """What was thrown away over a window, per product, with totals."""

    #: Largest value first, then the heaviest; at most the first two hundred.
    products: list[WastedProductDTO] = Field(default_factory=list)
    #: All the products the totals below cover.
    product_count: int = 0
    #: ``None`` where no product's weight (volume) is known.
    weight_kg: float | None = None
    volume_l: float | None = None
    #: Products left out of both totals.
    unmeasured_count: int = 0
    #: What the priced goods cost; ``None`` where nothing was priced.
    value: float | None = None
    #: Products whose value is missing or covers only part of them.
    unpriced_count: int = 0


class ConsumptionStatsDTO(BaseModel):
    """Usage and disposal aggregates over a time window."""

    #: The ten largest by quantity, then by name.
    most_consumed: list[ConsumptionItemDTO]
    #: The ten largest by value, then by name.
    most_wasted: list[ConsumptionItemDTO]
    #: Share of outflow events that were disposals — counted per event, not per money
    #: (that one is ``CostSummaryDTO.waste_value_percentage``). Counted from history, so
    #: it needs no valuation.
    waste_event_rate: float | None = None
    #: ``None`` where the ledger has no outgoing value for the window — see
    #: ``CostSummaryDTO.total_wasted``.
    total_consumed_value: float | None
    total_wasted_value: float | None
    consumption_by_category: list[CategoryConsumptionDTO]
    waste: WasteReportDTO = Field(default_factory=WasteReportDTO)


class OftenUsedProductDTO(BaseModel):
    """A product used repeatedly over a window and held by no record now."""

    #: ``None`` for records that name no product; the name identifies those.
    template_id: UUID | None
    name: str
    uses: int
    category_id: UUID | None = None
    uom_id: UUID | None = None
    unit: str | None = None


# --------------------------------------------------------------------------- #
# Cost summary
# --------------------------------------------------------------------------- #
class MonthlyTrendDTO(BaseModel):
    """A single month's spent and wasted totals, read from the cost ledger."""

    month: str
    spent: float
    wasted: float


class CategoryCostDTO(BaseModel):
    """Cost breakdown for a single category."""

    category_name: str
    #: The category's seed code, by which a reader's language names it; ``None`` for a
    #: category someone named themselves. The name is the fallback.
    category_code: str | None = None
    total_spent: float
    total_wasted: float
    items_count: int
    #: ``total_spent`` is summed off the records' prices — see
    #: ``CategoryStatsDTO.value_source``. ``total_wasted`` does come from the ledger.
    value_source: str = 'purchase_price'
    #: Records in the category and window with no price to sum.
    unpriced_count: int = 0


class SavingsOpportunityDTO(BaseModel):
    """A product whose waste cost suggests a savings action."""

    product_name: str
    category_name: str
    #: See ``CategoryCostDTO.category_code``.
    category_code: str | None = None
    wasted_amount: float
    suggestion: str


class CostSummaryDTO(BaseModel):
    """Cost analysis: spent, wasted, trends, and savings opportunities."""

    total_spent: float
    #: What the disposals cost, or ``None`` when the ledger has no outgoing value for
    #: this window. An outflow is priced when it happens and cannot be priced
    #: afterwards, so the answer is unknown, not 0.00.
    total_wasted: float | None
    #: Share of spent VALUE that went to waste, in percent;
    #: ``ConsumptionStatsDTO.waste_event_rate`` counts events. ``None`` when
    #: ``total_wasted`` is unknown.
    waste_value_percentage: float | None = None
    #: Priced records left out of the sum because their currency is not the
    #: organization's.
    excluded_other_currency_count: int = 0
    #: Where ``total_spent``, ``total_wasted`` and ``monthly_trend`` come from. The
    #: per-category rows say their own source.
    value_source: str = 'valuation_layers'
    top_expensive_categories: list[CategoryCostDTO]
    monthly_trend: list[MonthlyTrendDTO]
    savings_opportunities: list[SavingsOpportunityDTO]


# --------------------------------------------------------------------------- #
# Rotation analysis
# --------------------------------------------------------------------------- #
class RotationItemDTO(BaseModel):
    """A single stock item with its days-in-storage and value."""

    item_id: str
    name: str
    brand: str | None
    days_in_storage: int
    category: str
    #: See ``CategoryCostDTO.category_code``.
    category_code: str | None = None
    value: float
    quantity: float
    location: str


class CategoryRotationDTO(BaseModel):
    """Average days-in-storage aggregated per category."""

    category_name: str
    #: See ``CategoryCostDTO.category_code``.
    category_code: str | None = None
    average_days: float | None
    item_count: int


class RotationAnalysisDTO(BaseModel):
    """Stock-age metrics: how long held stock has been sitting, slow movers, dead stock.

    The age figures say how old the stock on hand is. They are not inventory turnover
    (COGS / average stock, or DIO), which would need a field of its own.
    """

    #: Average age, in days, of the stock currently on hand.
    average_stock_age_days: float | None = None
    #: Median age, in days, of the stock currently on hand.
    median_stock_age_days: float | None = None
    average_days_to_consume: float
    median_days_to_consume: float
    active_items_count: int
    consumed_items_count: int
    slow_movers: list[RotationItemDTO]
    slow_movers_count: int
    slow_movers_value: float
    dead_stock: list[RotationItemDTO]
    dead_stock_count: int
    dead_stock_value: float
    rotation_by_category: list[CategoryRotationDTO]
    #: Price times quantity off the records: age belongs to a record on a shelf, and the
    #: ledger does not know shelves.
    value_source: str = 'purchase_price'


# --------------------------------------------------------------------------- #
# Stock reconciliation (drift detection)
# --------------------------------------------------------------------------- #
class ReconciliationDTO(BaseModel):
    """The stock reconciliation: the shelf against its ledger and its cost.

    "The shelf" is the records summed per ``(template, location)``. Shelf vs movement
    ledger: a gap between the two (see ADR-022) is measured here, so a growing one is
    visible. Layers vs shelf: stock that arrived without a priced receipt has no cost
    layer, and the gap counts what the cost history does not cover.

    ``items_scanned`` counts the live records on a product card, the rows the shelf is
    summed from.
    """

    items_scanned: int
    #: ``(template, location)`` combos where the shelf and the movement ledger disagree.
    #: ``None`` when that pair was not measured.
    quant_move_drift_count: int | None = None
    #: Total absolute disagreement of that pair, in stock units.
    quant_move_drift_total: Decimal | None = None
    #: Templates where the cost layers and the shelf disagree.
    layer_quant_drift_count: int | None = None
    #: Total absolute disagreement of that pair, in stock units.
    layer_quant_drift_total: Decimal | None = None


class PreviousMeasurementDTO(BaseModel):
    """What the scheduled reconciliation pass before this one measured.

    The pass the drift warning compares against, taken at ``measured_at``. The figures
    carry the report's own names.
    """

    measured_at: datetime
    quant_move_drift_count: int
    quant_move_drift_total: Decimal
    layer_quant_drift_count: int
    layer_quant_drift_total: Decimal


# --------------------------------------------------------------------------- #
# Expense forecast
# --------------------------------------------------------------------------- #
class ExpenseForecastDTO(BaseModel):
    """Predicted future spending derived from historical purchase trends.

    Covers a forecast period (week/month/quarter), with the top cost-driver categories
    and the waste reduction potential.
    """

    forecast_period: str
    predicted_spending: float
    historical_avg: float
    trend: str
    trend_percentage: float | None
    top_cost_drivers: list[CategoryCostDTO]
    waste_reduction_potential: float
    confidence: float
    # How much history the prediction stands on, and how much it needs, so a screen
    # without enough data can say how much is missing.
    weeks_of_data: int = 0
    weeks_required: int = 0
    #: The weekly series behind ``predicted_spending`` and ``historical_avg`` is read
    #: from the receipt layers, by their business date. ``top_cost_drivers`` say their
    #: own source.
    value_source: str = 'valuation_layers'
