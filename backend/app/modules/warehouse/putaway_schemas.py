"""Pydantic schemas for PutawayRule CRUD."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.exceptions import ServiceRejectionError


class PutawayRuleCreate(BaseModel):
    """At least one match key and one target shelf must be set.

    ``location_ids`` is the rule's ordered list, walked in order, first fit wins.
    ``target_location_id`` is the deprecated spelling of a list of one.
    """

    product_template_id: UUID | None = None
    category_id: UUID | None = None
    context_tag: str | None = Field(default=None, max_length=100)
    location_type_code: str | None = Field(default=None, max_length=50)
    location_ids: list[UUID] = Field(default_factory=list)
    target_location_id: UUID | None = None
    priority: int = Field(default=100, ge=0)
    is_active: bool = True

    @model_validator(mode='after')
    def _locations_present(self) -> PutawayRuleCreate:
        if not self.location_ids and self.target_location_id is None:
            raise ValueError('Provide location_ids (ordered) or target_location_id.')
        if len(set(self.location_ids)) != len(self.location_ids):
            raise ValueError('location_ids must not repeat a location.')
        return self

    @model_validator(mode='after')
    def _at_least_one_match(self) -> PutawayRuleCreate:
        if (
            self.product_template_id is None
            and self.category_id is None
            and not self.context_tag
            and not self.location_type_code
        ):
            raise ValueError(
                'At least one of product_template_id, category_id, '
                'context_tag, storage_type_code must be set.'
            )
        return self


class PutawayRuleUpdate(BaseModel):
    product_template_id: UUID | None | None = None
    category_id: UUID | None | None = None
    context_tag: str | None | None = Field(default=None, max_length=100)
    location_type_code: str | None | None = Field(default=None, max_length=50)
    # Replaces the whole list; an empty one is refused, not a clearing.
    location_ids: list[UUID] | None = None
    target_location_id: UUID | None = None
    priority: int | None = Field(default=None, ge=0)
    is_active: bool | None = None


class PutawayRuleLocationOut(BaseModel):
    """One shelf on a rule's ordered list, with its live state."""

    location_id: UUID
    position: int
    location_name: str | None = None
    # False when the shelf cannot take goods (archived or virtual); the resolver
    # skips it.
    active: bool = True
    # Why: ``archived``, ``not_internal``, ``receiving`` or ``quarantine``; None
    # while it takes goods.
    unavailable_reason: str | None = None

    model_config = ConfigDict(from_attributes=True)


class PutawayRuleOut(BaseModel):
    id: UUID
    organization_id: UUID
    product_template_id: UUID | None
    category_id: UUID | None
    context_tag: str | None
    location_type_code: str | None
    # Head of the ordered list; None only for a rule with no shelves, which
    # creation refuses.
    target_location_id: UUID | None = None
    # Ordered shelves with names and live state; ``target_location_*`` mirror the
    # head.
    locations: list[PutawayRuleLocationOut] = Field(default_factory=list)
    priority: int
    is_active: bool
    created_at: datetime
    # Display names resolved by the router, not stored.
    product_template_name: str | None = None
    category_name: str | None = None
    target_location_name: str | None = None
    # False when the target cannot take goods (archived or virtual); the rules
    # list marks such rules.
    target_location_active: bool = True

    model_config = ConfigDict(from_attributes=True)


class PutawayCapacityCreate(BaseModel):
    """One shelf's limit for one product, in the product's stock unit."""

    location_id: UUID
    product_template_id: UUID
    max_quantity: Decimal = Field(gt=0)


class PutawayCapacityUpdate(BaseModel):
    """Only the number changes; shelf and product identify the entry."""

    max_quantity: Decimal = Field(gt=0)


class PutawayCapacityOut(BaseModel):
    id: UUID
    organization_id: UUID
    location_id: UUID
    product_template_id: UUID
    max_quantity: Decimal
    # Read-only, resolved by the router for a reader without UUIDs.
    location_name: str | None = None
    product_template_name: str | None = None
    # The stock unit's symbol, so the screen can say "10 kg". None without a unit.
    product_unit_symbol: str | None = None
    # The same pair's replenishment rule, read at response time, to warn when it
    # wants more than the shelf holds. No rule: null and False.
    reorder_max_quantity: Decimal | None = None
    reorder_over_capacity: bool = False

    model_config = ConfigDict(from_attributes=True)


class PutawayLocationSettingOut(BaseModel):
    """A location's product mix. Absent row reads mixed — the default."""

    location_id: UUID
    single_product: bool = False

    model_config = ConfigDict(from_attributes=True)


class PutawayLocationSettingUpdate(BaseModel):
    single_product: bool


class WarehouseReceivingOut(BaseModel):
    """How one warehouse receives. A warehouse with no row receives in one step."""

    warehouse_id: UUID
    two_step: bool
    #: True when the warehouse stores goods wherever there is room: put-away
    #: never asks whether a shelf is a product's home there.
    free_placement: bool = False
    #: Where its two-step receipts land; kept after switching back to one
    #: step, while goods may still wait there.
    receiving_location_id: UUID | None = None
    receiving_location_name: str | None = None


class WarehouseReceivingUpdate(BaseModel):
    """The choices sent are changed; the ones left out stay as they were."""

    two_step: bool | None = None
    free_placement: bool | None = None

    @model_validator(mode='after')
    def _something_to_change(self) -> WarehouseReceivingUpdate:
        if self.two_step is None and self.free_placement is None:
            raise ServiceRejectionError('no_fields_to_update')
        return self


class PutawayOccupancyEntry(BaseModel):
    """One product on a shelf: what stands there against its limit.

    Quantities are in the product's stock unit, like the limit. ``share`` is its
    part of the shelf in percent. Without a limit here there is no share:
    unmeasured, not zero.
    """

    product_template_id: UUID
    product_template_name: str | None = None
    product_unit_symbol: str | None = None
    quantity: Decimal
    max_quantity: Decimal | None
    share: int | None


class PutawayOccupancyCell(BaseModel):
    """One shelf in the occupancy grid.

    ``fill`` is the sum in percent of every limited product's share, as the
    putaway planner decides. ``status`` is ``empty`` / ``no_limit`` / ``ok`` /
    ``nearly_full`` (from 85%) / ``over``; ``unmeasured`` means a product without
    a limit stands here uncounted. ``capacity_used`` / ``capacity_max`` belong
    to the product with the largest share, named by ``capacity_product_name``.
    ``fill`` and the capacity fields are null on an unlimited shelf, which shows
    ``items_count`` instead.

    ``entries`` lists every product in one location's read. The whole-floor
    overview lists only limited products, and the product of a single-product
    shelf; ``products`` counts them all.
    """

    # No defaults: a default would make the generated type optional though the
    # wire never omits the field. Null means no limit.
    location_id: UUID
    location_name: str | None
    entries: list[PutawayOccupancyEntry]
    capacity_product_name: str | None
    capacity_used: Decimal | None
    capacity_max: Decimal | None
    capped_products: int
    #: Products standing on the shelf, whether ``entries`` lists them or not.
    products: int
    fill: int | None
    status: Literal['empty', 'no_limit', 'ok', 'nearly_full', 'over']
    unmeasured: bool
    items_count: int


class PutawayOccupancySignal(BaseModel):
    """A sentence the company overview quotes.

    A nearly full shelf names the shelf and fill; receipt lines with nowhere to
    go carry only a count. The unused fields stay null.
    """

    code: str
    location_id: UUID | None = None
    location_name: str | None = None
    fill: int | None = None
    count: int | None = None


class PutawayOccupancyOut(BaseModel):
    """The occupancy read: every shelf under one location, and the signals."""

    locations: list[PutawayOccupancyCell]
    signals: list[PutawayOccupancySignal]


class PutawayPreviewLineIn(BaseModel):
    """One line of a receipt the receive screen has not saved yet.

    Fields mirror a document line: record or catalogue product, quantity in its
    stated unit, and the shelf named over the plan.
    """

    item_id: UUID | None = None
    product_template_id: UUID | None = None
    quantity: Decimal = Field(ge=0)
    uom_id: UUID | None = None
    target_location_id: UUID | None = None
    #: A lot already on record keeps its own date, so no shelf-life suggestion.
    batch_number: str | None = Field(default=None, max_length=100)


class PutawayPreviewRequest(BaseModel):
    """Where a delivery is going, and the lines it brings.

    ``target_location_id`` is the document's destination: rules override it, and
    unruled lines land on it.
    """

    target_location_id: UUID
    lines: list[PutawayPreviewLineIn] = Field(min_length=1, max_length=500)


class PutawayPreviewLineOut(BaseModel):
    """Where one unsaved line will land, and who decided.

    Field names match ``DocumentLine``'s plan fields so one component serves the
    saved document and the form.
    """

    planned_location_id: UUID | None = None
    planned_location_name: str | None = None
    planned_source: str
    planned_rule_match_key: str | None = None
    planned_rule_match_name: str | None = None
    planned_rule_warning: str | None = None
    planned_over_capacity: bool = False
    planned_capacity_used: Decimal | None = None
    planned_capacity_max: Decimal | None = None
    planned_shelf_fill: int | None = None
    #: The expiry the product card proposes when the line names none and its lot
    #: is new.
    proposed_expiry_date: date | None = None
    #: What to scan for the line: its product card's barcode or SKU.
    product_code: str | None = None


class PutawayOccupancySummary(BaseModel):
    """What a location holds, counted over the shelves under it.

    ``average_fill`` covers limited shelves only (unlimited ones have no fill),
    each capped at 100% so one overflow does not hide shelves with room.
    ``full`` includes shelves over their limit.
    """

    shelves: int
    with_limit: int
    full: int
    over: int
    empty: int
    average_fill: int | None


class PutawayOccupancyNode(BaseModel):
    """One location of the occupancy tree.

    Listed depth first, parents before children. ``cell`` is set on a shelf (no
    children, or holding stock or a limit itself), ``summary`` on a location with
    others under it.
    """

    location_id: UUID
    parent_id: UUID | None
    name: str
    short_code: str | None
    sequence: int | None
    depth: int
    has_children: bool
    cell: PutawayOccupancyCell | None
    summary: PutawayOccupancySummary | None


class PutawayOccupancyOverview(BaseModel):
    """Every warehouse and shelf of the organization in one answer.

    Cells carry fill, not contents: all product groups of a large floor would
    make the answer tens of megabytes.
    """

    nodes: list[PutawayOccupancyNode]
    totals: PutawayOccupancySummary


class HomeShelfOffer(BaseModel):
    """What a put-away says about the shelf the goods were put on.

    ``set``: the product has no home shelf and this one is offered. ``change``:
    it has another, and this one is offered instead. ``refused``: this shelf
    cannot be a home; ``reason`` says why.
    """

    kind: Literal['set', 'change', 'refused']
    reason: Literal['receiving', 'quarantine', 'not_stock'] | None = None
    product_template_id: UUID
    product_name: str | None = None
    location_id: UUID
    location_name: str | None = None
    #: The current home, which ``change`` offers to replace.
    usual_location_id: UUID | None = None
    usual_location_name: str | None = None


class HomeShelfSet(BaseModel):
    """The product and the shelf that becomes its home."""

    product_template_id: UUID
    location_id: UUID


class HomeShelfOut(BaseModel):
    """The rule that now holds the product's home shelf, first on its list."""

    rule_id: UUID
    product_template_id: UUID
    location_id: UUID


class HomeShelfSilencedOut(BaseModel):
    """A product whose put-away does not ask for a home shelf."""

    product_template_id: UUID
    product_name: str | None = None
