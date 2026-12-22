"""Per-event payload contracts.

One Pydantic model per emitted event. Fields declared here are the stable,
typed part of the contract; ``extra='allow'`` (inherited) tolerates
transitional extras such as ORM objects attached by legacy emitters —
those extras are NOT part of the contract and must not be relied on by
subscribers.

Fields typed ``Any`` marked "transitional" carry an ORM object (or a
``jsonable_encoder`` dict of one) until the emitter migrates to a DTO.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

from pydantic import Field

from ._base import EventPayload, TenantEventPayload

# ── Items ────────────────────────────────────────────────────────────────────


class _StockFigures(TenantEventPayload):
    """What the record held before the event and after it.

    ``quantity_change`` is ``new_quantity - previous_quantity``: negative when
    stock left, zero when the event changed something else about the record.
    """

    previous_quantity: Decimal | None = None
    new_quantity: Decimal | None = None
    quantity_change: Decimal | None = None


class ItemCreatedPayload(_StockFigures):
    item: Any = None  # transitional: ORM Item
    user_id: str | None = None  # the actor, one key on every item event


class ItemUpdatedPayload(_StockFigures):
    item: Any = None  # transitional: ORM Item
    changes: dict[str, Any] = Field(default_factory=dict)
    user_id: str | None = None


class ItemDeletedPayload(_StockFigures):
    item_id: str
    user_id: str | None = None


class ItemMovedPayload(TenantEventPayload):
    item: Any = None  # transitional: ORM Item
    changes: dict[str, Any] = Field(default_factory=dict)
    user_id: str | None = None


class ItemQuantityEventPayload(_StockFigures):
    """Shared shape for item.used / item.disposed."""

    item: Any = None  # transitional: ORM Item
    quantity: float
    user_id: str


# ── Categories & locations ────────────────────────────────────────────────────


class CategoryCreatedPayload(TenantEventPayload):
    category_id: str


class CategoryUpdatedPayload(TenantEventPayload):
    category_id: str


class CategoryDeletedPayload(TenantEventPayload):
    category_id: str


class StorageCreatedPayload(TenantEventPayload):
    location_id: str


class StorageUpdatedPayload(TenantEventPayload):
    location_id: str
    changes: dict[str, Any] = Field(default_factory=dict)


class StorageDeletedPayload(TenantEventPayload):
    location_id: str


# ── Users & modules ──────────────────────────────────────────────────────────


class UserJoinedOrgPayload(TenantEventPayload):
    user: Any = None  # the member: id, email, full_name, role


class UserLeftOrgPayload(TenantEventPayload):
    user: Any = None  # the member: id, email, full_name, role


class ModuleEnabledPayload(TenantEventPayload):
    module_name: str


class ModuleDisabledPayload(TenantEventPayload):
    module_name: str


# ── Labels ───────────────────────────────────────────────────────────────────


class LabelBatchGeneratedPayload(TenantEventPayload):
    count: int
    label_ids: list[str] = Field(default_factory=list)
    label_type: str | None = None
    prefix: str | None = None
    created_by: str | None = None


class LabelBatchExportedPayload(TenantEventPayload):
    count: int
    label_ids: list[str] = Field(default_factory=list)
    width_mm: float | None = None
    height_mm: float | None = None


# ── Equipment module ─────────────────────────────────────────────────────────
# Module-owned contracts. They live in core until the planned move; each
# module re-declares them via ``register_payload`` in ``on_startup``.


class EquipmentCheckoutPayload(TenantEventPayload):
    """Module-owned (equipment) — lives here until the planned move."""

    assignment_id: str
    item_id: str
    item_name: str = ''
    assigned_to_name: str = ''
    user_id: str | None = None


class EquipmentCheckinPayload(TenantEventPayload):
    """Module-owned (equipment) — lives here until the planned move."""

    assignment_id: str
    item_id: str
    item_name: str = ''
    assigned_to_name: str = ''
    checkin_condition: str | None = None
    new_status: str | None = None
    user_id: str | None = None


# ── Partners ─────────────────────────────────────────────────────────────────


class PartnerActivatedPayload(TenantEventPayload):
    partner_id: str


class PartnerDeactivatedPayload(TenantEventPayload):
    partner_id: str


# ── Warehouse module ─────────────────────────────────────────────────────────


class DocumentConfirmedPayload(TenantEventPayload):
    """Module-owned (warehouse) — lives here until the planned move.

    Each line says what it is about — ``product_id``, ``product_code``,
    ``lot_id`` and ``lot_number`` (where the line names a batch, the id once
    the batch exists), ``source_location_id`` and ``source_location_code``,
    ``target_location_id`` and ``target_location_code``, ``unit`` — beside
    ``expected_quantity`` and ``done_quantity``. A dispatch or a scrap that
    named no batch is reported once per batch its draw took.
    """

    document_id: str
    document_type: str
    lines: list[dict[str, Any]] = Field(default_factory=list)


class DocumentCompletedPayload(TenantEventPayload):
    """Module-owned (warehouse) — lives here until the planned move."""

    document_id: str
    document_type: str
    lines: list[dict[str, Any]] = Field(default_factory=list)


class DocumentCancelledPayload(TenantEventPayload):
    """Module-owned (warehouse) — lives here until the planned move."""

    document_id: str
    document_type: str
    lines: list[dict[str, Any]] = Field(default_factory=list)


class DocumentShippedPayload(TenantEventPayload):
    """Module-owned (warehouse) — lives here until the planned move.

    A topic of its own rather than keys in ``document.completed``: that one
    fires for every document type and names no document number, and a
    receiver that books shipments would have to listen to every receipt and
    stock take to find the dispatches among them.
    """

    document_id: str
    document_number: str
    document_type: str
    carrier: str
    tracking_number: str | None = None
    tracking_url: str | None = None
    package_count: int = 0
    shipped_at: str
    #: The dispatch's lines, shaped as in ``document.completed``.
    lines: list[dict[str, Any]] = Field(default_factory=list)


class DocumentReturnedPayload(TenantEventPayload):
    """Module-owned (warehouse) — lives here until the planned move.

    A return of a completed document was written; the goods have not moved yet.
    They move when the return itself completes (``document.completed``).
    """

    #: The return.
    document_id: str
    document_type: str
    #: The document whose goods it gives back.
    original_document_id: str


# ── Purchase orders module ───────────────────────────────────────────────────


class PurchaseOrderConfirmedPayload(TenantEventPayload):
    """Module-owned (purchase_orders) — lives here until the planned move."""

    po_id: str
    po_number: str


class PurchaseOrderCompletedPayload(TenantEventPayload):
    """Module-owned (purchase_orders) — lives here until the planned move."""

    po_id: str
    po_number: str


class PurchaseOrderCancelledPayload(TenantEventPayload):
    """Module-owned (purchase_orders) — lives here until the planned move."""

    po_id: str
    po_number: str


class ReceiptCreatedFromPOPayload(TenantEventPayload):
    """Module-owned (purchase_orders) — lives here until the planned move."""

    receipt_id: str
    receipt_number: str
    po_id: str
    po_number: str


# ── Recipes module ───────────────────────────────────────────────────────────


class RecipeCreatedPayload(TenantEventPayload):
    """Module-owned (recipes) — lives here until the planned move."""

    recipe_id: str
    name: str


class RecipePickingCompletedPayload(TenantEventPayload):
    """Module-owned (recipes) — lives here until the planned move."""

    session_id: str
    recipe_id: str
    servings: int
    items_consumed: list[dict[str, Any]] = Field(default_factory=list)


class RecipeMealPlanGeneratedPayload(TenantEventPayload):
    """Module-owned (recipes) — lives here until the planned move."""

    plan_id: str
    shopping_list_id: str
    to_buy_count: int


# ── Rentals module ───────────────────────────────────────────────────────────


class RentalBookingPayload(TenantEventPayload):
    """Module-owned (rentals) — lives here until the planned move.

    What every rentals event says about its booking: the window, the borrower
    (never the e-mail) and the lines, each naming an asset or a model.
    """

    booking_id: str
    status: str
    starts_at: str
    ends_at: str
    borrower_name: str = ''
    borrower_partner_id: str | None = None
    borrower_user_id: str | None = None
    lines: list[dict[str, Any]] = Field(default_factory=list)
    user_id: str | None = None


class RentalBookingExtendedPayload(RentalBookingPayload):
    """Module-owned (rentals) — ``ends_at`` is the new end."""

    previous_ends_at: str


class RentalUnitsPayload(RentalBookingPayload):
    """Module-owned (rentals) — the units a hand-out or a return moved.

    Each unit names its ``item_id``; on a return it carries its ``condition``.
    """

    units: list[dict[str, Any]] = Field(default_factory=list)


# ── Production module ────────────────────────────────────────────────────────


class BatchStartedPayload(TenantEventPayload):
    """Module-owned (maker) — lives here until the planned move.

    A run was started: its ingredients left the records and it is under way.
    ``went_in`` has one object per ingredient line — ``template_id``,
    ``qty`` and ``unit`` as the run took them. Quantities are strings.
    """

    batch_id: str
    number: str | None = None
    recipe_id: str | None = None
    output_template_id: str
    planned_qty: str
    went_in: list[dict[str, Any]] = Field(default_factory=list)


class BatchPortionAddedPayload(TenantEventPayload):
    """Module-owned (maker) — lives here until the planned move.

    One portion of an in-progress run's output was put on the shelf.
    """

    batch_id: str
    number: str | None = None
    output_template_id: str
    portion_id: str
    qty: str
    made_on: str
    lot_name: str | None = None


class BatchFinishedPayload(TenantEventPayload):
    """Module-owned (maker) — lives here until the planned move.

    A run closed, whether it was finished after a start or completed in one
    step. ``went_in`` is what its ingredient lines took (``template_id``,
    ``qty``, ``unit``); ``came_out`` is the quantity of the product it made,
    portions included. ``loss`` is the processing loss the run kept —
    ``weight_in_g``, ``weight_out_g``, ``lost_g`` and ``percent`` — or None
    when something it took or made cannot be weighed.
    """

    batch_id: str
    number: str | None = None
    recipe_id: str | None = None
    output_template_id: str
    planned_qty: str
    went_in: list[dict[str, Any]] = Field(default_factory=list)
    came_out: str
    loss: dict[str, Any] | None = None


class BatchMovedPayload(TenantEventPayload):
    """Module-owned (maker) — lives here until the planned move.

    A planned run was given another day or another size. ``production_date``
    is the day it is planned for now (empty when it has none) and
    ``planned_qty`` what it plans to make.
    """

    batch_id: str
    number: str | None = None
    output_template_id: str
    planned_qty: str
    production_date: str | None = None


class BatchCancelledPayload(TenantEventPayload):
    """Module-owned (maker) — lives here until the planned move.

    A run was called off and will make nothing.
    """

    batch_id: str
    number: str | None = None
    output_template_id: str


class PurchaseOrderReceivedShortPayload(TenantEventPayload):
    """Module-owned (purchase_orders) — lives here until the planned move.

    A receipt of the order was completed and the order still waits for goods.
    """

    po_id: str
    po_number: str


__all__ = [
    'BatchCancelledPayload',
    'BatchFinishedPayload',
    'BatchMovedPayload',
    'BatchPortionAddedPayload',
    'BatchStartedPayload',
    'CategoryCreatedPayload',
    'CategoryDeletedPayload',
    'CategoryUpdatedPayload',
    'DocumentCancelledPayload',
    'DocumentCompletedPayload',
    'EquipmentCheckinPayload',
    'EquipmentCheckoutPayload',
    'EventPayload',
    'ItemCreatedPayload',
    'ItemDeletedPayload',
    'ItemMovedPayload',
    'ItemQuantityEventPayload',
    'ItemUpdatedPayload',
    'LabelBatchExportedPayload',
    'LabelBatchGeneratedPayload',
    'ModuleDisabledPayload',
    'ModuleEnabledPayload',
    'PartnerActivatedPayload',
    'PartnerDeactivatedPayload',
    'PurchaseOrderCancelledPayload',
    'PurchaseOrderCompletedPayload',
    'PurchaseOrderConfirmedPayload',
    'PurchaseOrderReceivedShortPayload',
    'ReceiptCreatedFromPOPayload',
    'RecipeCreatedPayload',
    'RecipeMealPlanGeneratedPayload',
    'RecipePickingCompletedPayload',
    'RentalBookingExtendedPayload',
    'RentalBookingPayload',
    'RentalUnitsPayload',
    'StorageCreatedPayload',
    'StorageDeletedPayload',
    'StorageUpdatedPayload',
    'UserJoinedOrgPayload',
    'UserLeftOrgPayload',
]


# ── Sales module ─────────────────────────────────────────────────────────────


class SalesOrderConfirmedPayload(TenantEventPayload):
    """Module-owned (sales) — lives here until the planned move."""

    order_id: str
    order_number: str


class SalesOrderCancelledPayload(TenantEventPayload):
    """Module-owned (sales) — lives here until the planned move."""

    order_id: str
    order_number: str
    #: ``seller`` or ``customer``.
    ended_by: str
