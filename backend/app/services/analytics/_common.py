"""Shared lookup helpers for analytics read-models.

Org-scoped storage-id resolution and currency lookup, used across the
dashboard, cost, and consumption read-models so each query does not
re-implement the same sub-selects.
"""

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

#: What a report calls the bucket of records with no category. It is a bucket,
#: not a category of the catalogue: the screens say it in the reader's language.
UNCATEGORIZED = 'Uncategorized'


def rounded(value: Decimal | float | None, places: int = 2) -> float:
    """Round *value* the way the rest of the application rounds money.

    Python's ``round`` is banker's rounding on a binary float: it sends a half
    to the nearest even digit, and it does not see a half at all where the
    binary representation falls a hair under one. Every invoice, document line
    and cost layer here rounds half away from zero, so a figure on a report
    and the same figure in the register disagreed by a cent — on the screen
    a person opens precisely to compare the two.

    Floats are still accepted: not every source upstream is exact yet, and a
    report must not crash on the ones that are not.
    """
    if value is None:
        return 0.0
    return float(quantise(Decimal(str(value)), places))


async def get_internal_storage_ids_async(
    db: AsyncSession, org_id: UUID, hidden_tags: set[str] | None = None
) -> list[UUID]:
    """IDs of internal-usage storage locations for an organization.

    *hidden_tags* leaves out the places a vertical module owns (an equipment
    rack), the way a general report leaves out its records — see
    :func:`app.core.module_ownership.hidden_module_tags_async`.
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
    """Records that stand on no place a hidden vertical module owns.

    The counterpart of :func:`get_internal_storage_ids_async` for a report
    about what was bought rather than what stands on the shelves: where a
    purchase stands now says nothing about whether it was bought, and a
    record used up is filed under the virtual Consumed place. Only a
    module's own places (an equipment rack) leave with the module.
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

    A customer's return is a receipt by type and buys nothing; the receipt
    marks the rows it writes for one as ``returned``.
    """
    changes = ItemHistory.changes
    return and_(
        changes['reason'].as_string() == 'document_execution',
        changes['document_type'].as_string() == 'IN',
        changes['returned'].as_string().is_(None),
    )


def declared_as_a_purchase() -> ColumnElement[bool]:
    """True for a history row whose inflow a module declared a purchase.

    A module brings stock in through the same doors as every other writer:
    ``history_changes`` on ``core_api.items.create_async`` for a record the
    inflow opens, ``history_changes`` on ``core_api.items.update_quantity_async``
    or the ``history`` of a ``RecordPostDTO`` for a record it tops up. The
    key ``purchase`` with a true value is the declaration; the other keys
    say how the goods arrived, which does not decide whether they were
    bought.

    Compared as text, and never NULL: the history is the module's to write,
    so another value under the key declares nothing, where a cast to a
    boolean would fail every report that reads the row.
    """
    return func.coalesce(ItemHistory.changes['purchase'].as_string(), '') == 'true'


def declares_a_purchase(history_changes: dict[str, Any] | None) -> bool:
    """:func:`declared_as_a_purchase`, asked of a history about to be written."""
    value = (history_changes or {}).get('purchase')
    return value is True or value == 'true'


def born_as_a_purchase(org_id: UUID) -> ColumnElement[bool]:
    """True for a record whose birth was a purchase, not a move of goods.

    A purchase is positively recognisable: it is entered by hand, imported,
    scanned, added by an AI agent, or received on a warehouse receipt
    (:func:`delivered_by_a_receipt`). Entered by hand, imported and scanned
    births say nothing about why in their history; the agent's add and the
    receipt say so and are let through by name, and so is the note that a unit
    other than the card's was chosen, which says how the quantity was typed,
    not why the record exists. A module's own inflow says it was bought by
    carrying ``purchase: true`` (:func:`declared_as_a_purchase`), whatever
    reason it gives beside it. Every other way a record comes to exist (a
    production run's output, the remainder of a split transfer, a stock
    count's surplus, an opened package, a reversed run's ingredient, a
    customer's return) carries some other reason or mark, so it leaves the
    record out and a new kind of birth stays out without being listed here.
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
    record's conversions into a card's unit written after *recorded_at*, or of
    all of them when it is not given; 1 when there is none. A report that
    multiplies a recorded quantity by the record's present unit price needs
    both in one unit.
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
    # SQL has no aggregate for a product; the rounding takes off what the way
    # through the logarithms leaves in the last places.
    product = func.exp(func.sum(func.ln(sql_cast(factor, Numeric))))
    return func.coalesce(
        select(func.round(product, 12)).where(*conditions).scalar_subquery(), 1
    )


def quantity_born_with(org_id: UUID) -> ColumnElement[Any]:
    """The quantity a record was born with: what its purchase brought in.

    A record's own quantity says what it holds now — less once a unit of it
    is opened, some of it is used or part of it moves to another shelf, and
    nothing once it is used up. Every record is born through one door
    (``services/items/_create.py``), whose journal entry names the quantity
    it came into the world with, read in the unit the record is kept in now
    (:func:`_converted_since`); a record whose entry names none is read at
    what it holds.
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


#: The warehouse's document-line table, reached through the cost ledger's
#: ``document_line_id``. Core cannot import the module's model, and this read
#: needs only the three columns that tie a receipt's layer back to the
#: delivery that posted it: the document, and the record the line landed on.
_RECEIPT_LINES = table(
    'document_lines',
    column('id'),
    column('document_id'),
    column('item_id'),
)


def _receipt_value_by_line(organization_id: UUID, org_currency: str | None) -> Subquery:
    """``(document_id, item_id, value, quantity)`` per delivered line.

    A receipt posts one cost layer per document line, at what that line
    cost. A top-up reads that layer's value rather than the record's price:
    the record keeps the price its first delivery opened it at, so a second
    delivery at another price would otherwise be valued at the first one's.

    More than one line of the same product may land on the same record in
    one document; their values and quantities are summed here, and the
    caller apportions the total by the quantity each history row brought.
    That keeps the delivered value exact however the document split its
    lines, without pretending a line can be matched to a history row no
    column names.

    The layer's own currency is the supplier's, so a receipt in another
    currency is left out as the reports leave it out of the total; an
    unpriced layer carries no value and is read as such.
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
    """One row per purchase the window added to a record already standing.

    The row is ``(item_id, quantity, purchased_at, value)`` — what the
    top-up brought, in the unit the record is kept in now
    (:func:`_converted_since`), when it happened, and what it cost. A report
    that sums what was spent reads the value; one that counts purchases or
    measures how often a product is bought also needs the date of each
    delivery.

    A receipt into a place that already holds the product tops its record up,
    a correction raises a receipt afterwards, and a rescan adds to the record
    it finds. A number typed over a record's quantity is not a purchase, and
    neither is a customer's return. A module's inflow is one when the history
    it writes says ``purchase: true``
    (:func:`declared_as_a_purchase`), which is how a module declares goods it
    bought as opposed to goods it merely moved or made.

    A delivery a document posted is valued at what its receipt layer cost:
    the record keeps the price its first delivery opened it at, so a second
    delivery at another price must not be read at that price. A raise with
    no document line behind it — a rescan, or a module's declared purchase —
    falls back to the record's price, which is what those doors value it at.

    Each part is windowed on its own date: the birth on ``Item.created_at``,
    a top-up on ``ItemHistory.created_at``. A record born before the window
    and topped up inside it is the window's spend for the top-up alone.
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
    # A CASE, so a number is only read off the rows that hold one: an edit's
    # history keeps whole objects under ``old`` and ``new``, and the database
    # promises no order between the conditions of a WHERE.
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
    # The record is aliased: the report that joins this subquery has the
    # same table in its own FROM, and an unaliased price would be read from
    # the outer row instead of the record this history row belongs to.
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
    """``(item_id, quantity, value)`` — what the window's purchases added.

    The per-record sum of :func:`purchases_onto_standing_records`, in the unit
    the record is kept in now and at what each delivery cost.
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
    """The configured currency for an organization.

    Raises ``ValueError`` if the organization has no currency set.
    """
    result = await db.execute(
        select(Organization.currency).where(Organization.id == org_id)
    )
    row = result.first()
    if not row or not row[0]:
        raise ServiceRejectionError('organization_currency_missing')
    return cast(str, row[0])


#: Where a stock-value figure came from — carried on the DTO so a screen can
#: say it, and so two screens quoting one organization cannot disagree
#: silently about which arithmetic they used.
VALUE_FROM_LAYERS = 'valuation_layers'
VALUE_FROM_PURCHASE_PRICE = 'purchase_price'
#: No ledger value exists for the slice the reader asked about. The layers
#: know products, not shelves, so a filtered list cannot be priced from the
#: ledger — the response carries no figure instead of one invented from
#: rates the organization's other shelves earned.
VALUE_NOT_AVAILABLE_UNDER_FILTER = 'not_available_under_filter'
#: What population a stock value describes. The cost ledger knows products,
#: not shelves — a layer carries a product template and no location — so a
#: figure read from it is the organization's, whatever storage filter the
#: caller had in hand. A figure read off the records can follow the filter.
VALUE_SCOPE_ORGANIZATION = 'organization'
VALUE_SCOPE_LOCATIONS = 'locations'


def org_currency_filter(column: Any, org_currency: str | None) -> ColumnElement[bool]:
    """One currency policy, in one place: the organization's own, or unstated.

    An organization that has stated no currency keeps only the unstated
    prices in its sums — there is no "own" to match, so nothing else
    qualifies.

    Three reports had three answers. The overview added every price together
    whatever currency it was in, so złoty and euro made one number that meant
    nothing. The dashboard took only rows matching the organization exactly,
    so rows with no currency at all vanished from the total. Cost analysis
    took "ours or unstated" and counted what it left out — the right answer,
    and now everyone's.

    NULL means the organization's own currency: that is what every reader
    assumed before the column existed, and what the backfill wrote wherever
    it could.
    """
    return cast(ColumnElement[bool], (column == org_currency) | (column.is_(None)))


async def _org_offers_the_register_async(db: AsyncSession, org_id: UUID) -> bool:
    """Whether any enabled module of the organization reads the register.

    Documents, maker, purchase orders or stock takes — the modules whose
    manifests set ``consumes_stock_quant``. The register itself is kept for
    every organization; this answers only which
    screens speak from it, so that an organization without such a module
    sees what it always saw. The interface asks the same question of its own
    mirror of that list (``movementModules.ts``), and
    ``test_which_modules_record_movements`` fails the day the two disagree.

    Asked every time, on purpose: a memo cleared by nothing but a restart
    once left the answer depending on which worker took the request.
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
    """Whether this organization's stock is priced in the cost ledger.

    Two conditions, and both are about telling "worth nothing" apart from
    "nothing to say".

    The cost ledger is kept for every organization, but its figure is what
    the screens show only where a module that reads the register is enabled.
    An organization without one has always seen its stock valued off its
    records, and keeping the register for it too was not meant to
    change a number on its screens.

    And an organization that has the modules can still hold no cost: stock
    imported straight into the records, or standing there since before the
    ledger existed — the archived ``openbal01`` migration opened those shelves with
    layers at 0.00 marked ``unknown``, whose quantity is real and whose
    figure is not a cost (:attr:`StockValuationLayer.carries_a_cost`).
    Reading them reported 0.00 over records that carried their own price,
    which is the same defect this change exists to end, moved one room over.
    One layer carrying a cost puts the ledger back in charge of the whole
    organization — the tile, the list footer and the stock-as-of report ask
    this one question, so the three cannot name two sources.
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

    From the valuation layers where the organization keeps them: a receipt
    posts a layer at what it cost, and the remaining quantity times that cost
    is the value still on the shelf. ``Item.purchase_price`` cannot answer
    this — it is a field on a form, and a correction on a record moves that
    record's open layers through the ledger rather than summing prices
    nobody received goods at.

    *excluded* counts the rows left out because their currency is neither the
    organization's nor unstated. Two currencies do not add, and dropping them
    without saying so turns "we cannot total this" into "0.00".

    *hidden_tags* leaves a vertical module's records out of the figure, as
    the counts beside it leave them out: off the records record by record,
    from the ledger product by product (:func:`outside_module_products`).

    *scope* says whom the figure is about. The layers carry no location, so
    the ledger branch cannot honour *storage_ids* and does not pretend to:
    it answers for the whole organization and says so, rather than taking the
    filter and dropping it: a count of records in the internal locations
    would otherwise sit beside a value for every location there is.

    *in_production* is the part of *value* that belongs to no record: what a
    production run under way took off the shelves and has not put back. A
    screen that shows the figure without it cannot be reconciled with the
    rows beside it.
    """
    from app.models.stock_valuation_layer import StockValuationLayer

    org_currency = await get_org_currency_async(db, org_id)

    if await org_uses_valuation_layers_async(db, org_id):
        # Each product to the grosz and then the sum, as the stock-on-a-date
        # report adds the rows it prints: the two screens state one total.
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
        # What a run that is under way took off the layers and has not yet
        # put back is still the organization's: a started run does not make
        # the warehouse worth less until it finishes.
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
    """``(priced, unpriced)`` — the records on these shelves with a price, and without.

    Only for the value read off the records (no cost ledger): a record with
    no ``purchase_price`` adds nothing to the sum, so a shelf where nobody
    priced anything sums to 0.00 — a figure that reads as "worth nothing"
    when the honest answer is "nobody said". A record with nothing left is
    worth nothing either way and counts on neither side.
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
    """How many receipts still on the shelf have no known cost.

    A receipt nobody priced, of a product with no rate to borrow, posts a
    layer marked ``unknown``: its quantity is real and adds nothing to the
    stock value, so the tile reads as a complete total. The count is what
    lets it say it is not. Only the cost ledger can answer: the record-price
    branch has no layers to be empty.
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
    """The organization's own clock.

    ``Organization.timezone`` has existed on the row since the beginning and
    nothing in the backend ever read it: every report cut its days and months
    on the server's ``date.today()``. A warehouse in Auckland closing its
    month saw the boundary fall at 11am local, and an event at one in the
    morning on the local first of the month landed in the previous month's
    figures.

    An unreadable zone falls back to UTC rather than failing a report — a bad
    string in one row must not take the dashboard down — and says so once.
    """
    name = await db.scalar(
        select(Organization.timezone).where(Organization.id == org_id)
    )
    return zone_named(name, org_id)


def zone_named(name: str | None, org_id: UUID) -> ZoneInfo:
    """The zone an organization's ``timezone`` names, or UTC for an unusable one."""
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
    """What day it is where this organization is.

    For comparisons against date columns — expiry, the date something was
    added. *now* is a seam for tests; production passes nothing.
    """
    instant = now or datetime.now(UTC)
    return instant.astimezone(await org_timezone_async(db, org_id)).date()


async def org_window_start_async(
    db: AsyncSession, org_id: UUID, days: int, *, now: datetime | None = None
) -> datetime:
    """The instant *days* local days ago began, as a point in time.

    The reports compared a timestamp column against a bare date, which
    Postgres reads as midnight UTC — so "the last thirty days" started at a
    moment that had nothing to do with the organization's morning. Returning
    the instant its local day began puts the cut where the user would draw
    it, and every comparison site stays as it is.
    """
    tz = await org_timezone_async(db, org_id)
    instant = now or datetime.now(UTC)
    local_day = instant.astimezone(tz).date() - timedelta(days=days)
    return datetime.combine(local_day, time.min, tzinfo=tz)
