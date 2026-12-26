"""Org-scoped lookups and stock-value reads shared by the analytics reports."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Any, cast
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import (
    ColumnElement,
    Numeric,
    Subquery,
    and_,
    case,
    column,
    func,
    or_,
    select,
    table,
    true,
)
from sqlalchemy import cast as sql_cast
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.db_utils import in_ids
from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.core.module_ownership import general_rows, outside_module_products
from app.core.money import quantise
from app.core.work_in_progress import work_in_progress_value_async
from app.models import Item, ItemHistory, Organization, StorageLocation
from app.models.audit_log import AuditAction, AuditLog, AuditTargetType
from app.models.item_history import CARD_UNITS_PER_PREVIOUS_UNIT, ItemAction

logger = get_logger(__name__)

#: The bucket of records with no category; screens name it in the reader's language.
UNCATEGORIZED = 'Uncategorized'


def rounded(value: Decimal | float | None, places: int = 2) -> float:
    """Round half away from zero, as invoices, document lines and cost layers do.

    ``round`` is banker's rounding on a binary float and would differ from the
    register by a cent. None reads as 0.0; floats are accepted because not every
    source is exact.
    """
    if value is None:
        return 0.0
    return float(quantise(Decimal(str(value)), places))


async def get_internal_storage_ids_async(
    db: AsyncSession, org_id: UUID, hidden_tags: set[str] | None = None
) -> list[UUID]:
    """IDs of the organization's internal storage locations.

    *hidden_tags* leaves out places a vertical module owns (see
    :func:`app.core.module_ownership.hidden_module_tags_async`).
    """
    query = select(StorageLocation.id).where(
        StorageLocation.organization_id == org_id,
        StorageLocation.usage == 'internal',
    )
    if hidden_tags:
        query = query.where(
            or_(
                StorageLocation.context_tag.is_(None),
                StorageLocation.context_tag.notin_(hidden_tags),
            )
        )
    result = await db.execute(query)
    return [r[0] for r in result.all()]


def off_hidden_places(
    org_id: UUID, hidden_tags: set[str] | None
) -> ColumnElement[bool]:
    """Records not on a place owned by a hidden module.

    For reports about what was bought: where a purchase stands now (a used-up
    record is filed under the virtual Consumed place) says nothing about whether
    it was bought.
    """
    if not hidden_tags:
        return true()
    return Item.storage_location_id.notin_(
        select(StorageLocation.id).where(
            StorageLocation.organization_id == org_id,
            StorageLocation.context_tag.in_(hidden_tags),
        )
    )


def delivered_by_a_receipt() -> ColumnElement[bool]:
    """True for a history row of goods a receipt brought in from a supplier.

    A customer's return is a receipt by type but buys nothing; its rows are
    marked ``returned``.
    """
    changes = ItemHistory.changes
    return and_(
        changes['reason'].as_string() == 'document_execution',
        changes['document_type'].as_string() == 'IN',
        changes['returned'].as_string().is_(None),
    )


def declared_as_a_purchase() -> ColumnElement[bool]:
    """True for a history row whose inflow a module declared a purchase.

    The declaration is a true ``purchase`` key in the history the module writes:
    ``history_changes`` on ``core_api.items.create_async`` or
    ``update_quantity_async``, or the ``history`` of a ``RecordPostDTO``.

    Compared as text and never NULL: the module owns the value, and a cast to
    boolean would fail every report reading an odd one.
    """
    return func.coalesce(ItemHistory.changes['purchase'].as_string(), '') == 'true'


def declares_a_purchase(history_changes: dict[str, Any] | None) -> bool:
    """:func:`declared_as_a_purchase`, asked of a history about to be written."""
    value = (history_changes or {}).get('purchase')
    return value is True or value == 'true'


def born_as_a_purchase(org_id: UUID) -> ColumnElement[bool]:
    """True for a record whose birth was a purchase, not a move of goods.

    Manual, imported and scanned births carry no reason; an agent's add, a unit
    chosen over the card's, a receipt and a module-declared purchase are let
    through by name. Any other reason or mark (production output, split
    transfer, count surplus, opened package, reversed ingredient, customer
    return) leaves the record out, so a new kind of birth needs no listing.
    """
    reason = ItemHistory.changes['reason'].as_string()
    return (
        ~select(ItemHistory.id)
        .where(
            ItemHistory.organization_id == org_id,
            ItemHistory.item_id == Item.id,
            ItemHistory.action == ItemAction.CREATED.value,
            reason.isnot(None),
            reason.notin_(('mcp_create', 'unit_chosen_over_template')),
            ~delivered_by_a_receipt(),
            ~declared_as_a_purchase(),
        )
        .exists()
    )


def _converted_since(
    org_id: UUID, item_id: Any, recorded_at: Any = None
) -> ColumnElement[Any]:
    """What a quantity recorded for a record is multiplied by to read today.

    The product of the factors (:data:`CARD_UNITS_PER_PREVIOUS_UNIT`) of the
    record's unit conversions written after *recorded_at* (all of them when it
    is None), else 1. Needed to multiply a recorded quantity by the present unit
    price.
    """
    conversion = aliased(ItemHistory)
    factor = conversion.changes[CARD_UNITS_PER_PREVIOUS_UNIT].as_string()
    conditions = [
        conversion.organization_id == org_id,
        conversion.item_id == item_id,
        conversion.action == ItemAction.UPDATED.value,
        factor.isnot(None),
    ]
    if recorded_at is not None:
        conditions.append(conversion.created_at > recorded_at)
    # SQL has no product aggregate; rounding removes the logarithms' residue.
    product = func.exp(func.sum(func.ln(sql_cast(factor, Numeric))))
    return func.coalesce(
        select(func.round(product, 12)).where(*conditions).scalar_subquery(), 1
    )


def quantity_born_with(org_id: UUID) -> ColumnElement[Any]:
    """What a record's purchase brought in, not what it holds now.

    Read from the creation audit entry (every record is born through
    ``services/items/_create.py``), in the record's current unit
    (:func:`_converted_since`); an entry naming no quantity falls back to what
    the record holds.
    """
    born_with = (
        select(sql_cast(AuditLog.snapshot['quantity'].as_string(), Numeric))
        .where(
            AuditLog.organization_id == org_id,
            AuditLog.target_type == AuditTargetType.ITEM.value,
            AuditLog.target_id == Item.id,
            AuditLog.action == AuditAction.CREATE.value,
        )
        .order_by(AuditLog.created_at)
        .limit(1)
        .scalar_subquery()
    )
    return func.coalesce(
        born_with * _converted_since(org_id, Item.id), Item.quantity, 0
    )


#: The warehouse's document-line table, declared by hand because Core cannot
#: import the module's model.
_RECEIPT_LINES = table(
    'document_lines',
    column('id'),
    column('document_id'),
    column('item_id'),
)


def _receipt_value_by_line(organization_id: UUID, org_currency: str | None) -> Subquery:
    """``(document_id, item_id, value, quantity)`` per document and record.

    A top-up is valued at its receipt's cost layer, not the record's price,
    which is the first delivery's. Lines of one document landing on one record
    are summed; the caller apportions the total by the quantity each history row
    brought.

    Layers in another currency are left out, as the reports leave it out of
    totals; an unpriced layer carries no value.
    """
    from app.models.stock_valuation_layer import StockValuationLayer

    lines = _RECEIPT_LINES
    return (
        select(
            lines.c.document_id,
            lines.c.item_id,
            func.sum(StockValuationLayer.total_value).label('value'),
            func.sum(StockValuationLayer.quantity).label('quantity'),
        )
        .select_from(lines)
        .join(
            StockValuationLayer,
            StockValuationLayer.document_line_id == lines.c.id,
        )
        .where(
            StockValuationLayer.organization_id == organization_id,
            StockValuationLayer.direction == 'IN',
            StockValuationLayer.internal.is_(False),
            lines.c.item_id.isnot(None),
            or_(
                StockValuationLayer.currency == org_currency,
                StockValuationLayer.currency.is_(None),
            ),
        )
        .group_by(lines.c.document_id, lines.c.item_id)
        .subquery()
    )


def purchases_onto_standing_records(
    organization_id: UUID, date_from: datetime, org_currency: str | None
) -> Subquery:
    """``(item_id, quantity, purchased_at, value)`` per purchase added by top-up.

    A top-up is a purchase the window added to a record already standing; the
    quantity is in the record's current unit (:func:`_converted_since`).
    Purchases are receipts (and corrections raising one), rescans and module inflows
    declaring ``purchase: true``; a quantity typed over and a customer's return
    are not.

    A document's delivery is valued at its receipt layer's cost; a raise with no
    document line behind it (rescan, declared purchase) at the record's price,
    as those doors value it.

    Top-ups are windowed on ``ItemHistory.created_at`` (births on
    ``Item.created_at``, by the caller), so a record born before the window
    counts for its top-ups alone.
    """
    changes = ItemHistory.changes
    scanned = ItemHistory.action == ItemAction.QUANTITY_INCREASED_VIA_SCAN.value
    receipt_corrected = and_(
        changes['reason'].as_string() == 'document_execution',
        changes['document_type'].as_string() == 'CORRECTION',
        changes['corrects_document_type'].as_string() == 'IN',
        changes['returned'].as_string().is_(None),
    )
    received = and_(
        ItemHistory.action == ItemAction.QUANTITY_CHANGED.value,
        or_(delivered_by_a_receipt(), receipt_corrected),
    )
    declared = and_(
        ItemHistory.action == ItemAction.QUANTITY_CHANGED.value,
        declared_as_a_purchase(),
    )
    # A CASE, so numbers are read only off rows that hold them: an edit keeps
    # objects under ``old``/``new``, and WHERE conditions have no promised order.
    added = case(
        (scanned, sql_cast(changes['increment'].as_string(), Numeric)),
        (
            or_(received, declared),
            sql_cast(changes['new'].as_string(), Numeric)
            - sql_cast(changes['old'].as_string(), Numeric),
        ),
    )
    converted = added * _converted_since(
        organization_id, ItemHistory.item_id, ItemHistory.created_at
    )
    receipt = _receipt_value_by_line(organization_id, org_currency)
    # Aliased: the joining report has ``Item`` in its own FROM, and an unaliased
    # price would be read from the outer row.
    priced_item = aliased(Item)
    value = func.coalesce(
        receipt.c.value * added / func.nullif(receipt.c.quantity, 0),
        converted * func.coalesce(priced_item.purchase_price, 0),
    )
    return (
        select(
            ItemHistory.item_id,
            converted.label('quantity'),
            ItemHistory.created_at.label('purchased_at'),
            value.label('value'),
        )
        .outerjoin(
            receipt,
            and_(
                receipt.c.document_id == ItemHistory.source_document_id,
                receipt.c.item_id == ItemHistory.item_id,
            ),
        )
        .outerjoin(priced_item, priced_item.id == ItemHistory.item_id)
        .where(
            ItemHistory.organization_id == organization_id,
            ItemHistory.created_at >= date_from,
            or_(scanned, received, declared),
            added > 0,
        )
        .subquery()
    )


def bought_onto_standing_records(
    organization_id: UUID, date_from: datetime, org_currency: str | None
) -> Subquery:
    """``(item_id, quantity, value)`` per record.

    The sum of :func:`purchases_onto_standing_records`.
    """
    added = purchases_onto_standing_records(organization_id, date_from, org_currency)
    return (
        select(
            added.c.item_id,
            func.sum(added.c.quantity).label('quantity'),
            func.sum(added.c.value).label('value'),
        )
        .group_by(added.c.item_id)
        .subquery()
    )


async def get_org_currency_async(db: AsyncSession, org_id: UUID) -> str:
    """The organization's currency.

    Raises ``organization_currency_missing`` (a ``ValueError``) when none is set.
    """
    result = await db.execute(
        select(Organization.currency).where(Organization.id == org_id)
    )
    row = result.first()
    if not row or not row[0]:
        raise ServiceRejectionError('organization_currency_missing')
    return cast(str, row[0])


#: Where a stock-value figure came from, carried on the DTO so a screen can say it.
VALUE_FROM_LAYERS = 'valuation_layers'
VALUE_FROM_PURCHASE_PRICE = 'purchase_price'
#: Cost layers know products, not shelves, so a filtered list gets no figure
#: rather than one invented from the rates of other shelves.
VALUE_NOT_AVAILABLE_UNDER_FILTER = 'not_available_under_filter'
#: Whom a stock value describes: a ledger figure is the organization's whatever
#: storage filter was asked, a figure off the records follows the filter.
VALUE_SCOPE_ORGANIZATION = 'organization'
VALUE_SCOPE_LOCATIONS = 'locations'


def org_currency_filter(column: Any, org_currency: str | None) -> ColumnElement[bool]:
    """The reports' one currency policy: the organization's own, or unstated.

    NULL means the organization's own currency. An organization with no currency
    keeps only the unstated prices.
    """
    return cast(ColumnElement[bool], (column == org_currency) | (column.is_(None)))


async def _org_offers_the_register_async(db: AsyncSession, org_id: UUID) -> bool:
    """Whether any enabled module reads the stock register.

    Those are the modules whose manifests set ``consumes_stock_quant``. The
    register is kept for every organization; this decides only which screens
    speak from it. The frontend mirrors the list in ``movementModules.ts``,
    checked by ``test_which_modules_record_movements``.

    Not memoized: the answer would then depend on the worker taking the request.
    """
    from app.core.module_registry import module_registry
    from app.models.organization import Organization

    enabled_modules = await db.scalar(
        select(Organization.enabled_modules).where(Organization.id == org_id)
    )
    if enabled_modules is None:
        return False

    enabled = set(enabled_modules)
    return any(
        mod.metadata.consumes_stock_quant
        for mod in module_registry.get_all()
        if mod.metadata.name in enabled
    )


async def org_uses_valuation_layers_async(db: AsyncSession, org_id: UUID) -> bool:
    """Whether stock value is read from the cost ledger.

    Both are needed: a module that reads the register is enabled (without one the
    screens keep their record-based numbers), and some layer carries a cost.
    Layers without one (opening balances marked ``unknown``,
    :attr:`StockValuationLayer.carries_a_cost`) would report 0.00 over priced
    records.

    The tile, the list footer and the stock-as-of report all ask this, so they
    name one source.
    """
    from app.models.stock_valuation_layer import StockValuationLayer

    if not await _org_offers_the_register_async(db, org_id):
        return False
    has_cost = await db.scalar(
        select(func.count())
        .select_from(StockValuationLayer)
        .where(
            StockValuationLayer.organization_id == org_id,
            StockValuationLayer.direction == 'IN',
            StockValuationLayer.carries_a_cost,
        )
        .limit(1)
    )
    return bool(has_cost)


async def stock_value_async(
    db: AsyncSession,
    org_id: UUID,
    storage_ids: list[UUID],
    hidden_tags: set[str] | None = None,
) -> tuple[float, str, int, str, float]:
    """``(value, source, excluded, scope, in_production)`` — what the stock on
    hand is worth.

    Read from the valuation layers where the organization uses them, else off
    the records in *storage_ids*. *excluded* counts rows left out for being in
    another currency, as two currencies do not add. *hidden_tags* leaves a
    module's records (in the ledger, its products) out.

    Layers carry no location, so the ledger figure ignores *storage_ids* and
    *scope* says it is the organization's. *in_production* is the part of
    *value* a production run under way holds, which belongs to no record.
    """
    from app.models.stock_valuation_layer import StockValuationLayer

    org_currency = await get_org_currency_async(db, org_id)

    if await org_uses_valuation_layers_async(db, org_id):
        # Rounded per product and then summed, as the stock-on-a-date report
        # does, so both state one total.
        by_product = (
            select(
                func.round(
                    func.sum(
                        StockValuationLayer.remaining_qty
                        * StockValuationLayer.unit_cost
                    ),
                    2,
                ).label('value')
            )
            .where(
                StockValuationLayer.organization_id == org_id,
                StockValuationLayer.direction == 'IN',
                StockValuationLayer.remaining_qty > 0,
                org_currency_filter(StockValuationLayer.currency, org_currency),
                outside_module_products(
                    StockValuationLayer.product_template_id, org_id, hidden_tags
                ),
            )
            .group_by(StockValuationLayer.product_template_id)
            .subquery()
        )
        value = await db.scalar(select(func.coalesce(func.sum(by_product.c.value), 0)))
        excluded = await db.scalar(
            select(func.count()).where(
                StockValuationLayer.organization_id == org_id,
                StockValuationLayer.direction == 'IN',
                StockValuationLayer.remaining_qty > 0,
                outside_module_products(
                    StockValuationLayer.product_template_id, org_id, hidden_tags
                ),
                StockValuationLayer.currency.is_not(None),
                StockValuationLayer.currency != org_currency,
            )
        )
        # A run under way has taken stock off the layers; it is still the
        # organization's.
        in_production = await work_in_progress_value_async(db, org_id)
        return (
            float(value or 0) + float(in_production),
            VALUE_FROM_LAYERS,
            int(excluded or 0),
            VALUE_SCOPE_ORGANIZATION,
            float(in_production),
        )

    value = await db.scalar(
        select(
            func.coalesce(
                func.sum(Item.quantity * func.coalesce(Item.purchase_price, 0)), 0
            )
        ).where(
            in_ids(Item.storage_location_id, storage_ids),
            Item.is_deleted.is_(False),
            org_currency_filter(Item.currency, org_currency),
            general_rows(hidden_tags),
        )
    )
    excluded = await db.scalar(
        select(func.count()).where(
            in_ids(Item.storage_location_id, storage_ids),
            Item.is_deleted.is_(False),
            general_rows(hidden_tags),
            Item.purchase_price.is_not(None),
            Item.currency.is_not(None),
            Item.currency != org_currency,
        )
    )
    return (
        float(value or 0),
        VALUE_FROM_PURCHASE_PRICE,
        int(excluded or 0),
        VALUE_SCOPE_LOCATIONS,
        0.0,
    )


async def priced_and_unpriced_records_async(
    db: AsyncSession, storage_ids: list[UUID], hidden_tags: set[str] | None = None
) -> tuple[int, int]:
    """``(priced, unpriced)`` — records on these shelves with a price, and without.

    For the value read off the records: unpriced shelves sum to 0.00, which
    reads as "worth nothing" rather than "nobody said". A record with nothing
    left counts on neither side.
    """
    row = (
        await db.execute(
            select(
                func.count(Item.id).filter(Item.purchase_price.is_not(None)),
                func.count(Item.id).filter(Item.purchase_price.is_(None)),
            ).where(
                in_ids(Item.storage_location_id, storage_ids),
                Item.is_deleted.is_(False),
                Item.quantity > 0,
                general_rows(hidden_tags),
            )
        )
    ).one()
    return int(row[0] or 0), int(row[1] or 0)


async def unvalued_stock_count_async(
    db: AsyncSession, org_id: UUID, hidden_tags: set[str] | None = None
) -> int:
    """How many layers still on the shelf have no known cost.

    A receipt nobody priced, of a product with no rate to borrow, posts an
    ``unknown`` layer that adds nothing to the stock value; this count lets the
    tile say the total is incomplete. 0 without the cost ledger.
    """
    from app.models.stock_valuation_layer import CostBasis, StockValuationLayer

    if not await org_uses_valuation_layers_async(db, org_id):
        return 0
    count = await db.scalar(
        select(func.count()).where(
            StockValuationLayer.organization_id == org_id,
            StockValuationLayer.direction == 'IN',
            StockValuationLayer.remaining_qty > 0,
            StockValuationLayer.cost_basis == CostBasis.UNKNOWN,
            outside_module_products(
                StockValuationLayer.product_template_id, org_id, hidden_tags
            ),
        )
    )
    return int(count or 0)


async def org_timezone_async(db: AsyncSession, org_id: UUID) -> ZoneInfo:
    """The organization's timezone, for cutting report days and months.

    An unreadable zone falls back to UTC with a warning, so one bad row does not
    take a report down.
    """
    name = await db.scalar(
        select(Organization.timezone).where(Organization.id == org_id)
    )
    try:
        return ZoneInfo(name or 'UTC')
    except (ZoneInfoNotFoundError, ValueError):
        logger.warning(
            'Organization %s has an unusable timezone %r; reading in UTC',
            org_id,
            name,
        )
        return ZoneInfo('UTC')


async def org_today_async(
    db: AsyncSession, org_id: UUID, *, now: datetime | None = None
) -> date:
    """Today where the organization is, for comparisons with date columns.

    *now* is a test seam.
    """
    instant = now or datetime.now(UTC)
    return instant.astimezone(await org_timezone_async(db, org_id)).date()


async def org_window_start_async(
    db: AsyncSession, org_id: UUID, days: int, *, now: datetime | None = None
) -> datetime:
    """The instant the local day *days* ago began.

    A timestamp compared with a bare date would be cut at midnight UTC.
    """
    tz = await org_timezone_async(db, org_id)
    instant = now or datetime.now(UTC)
    local_day = instant.astimezone(tz).date() - timedelta(days=days)
    return datetime.combine(local_day, time.min, tzinfo=tz)
