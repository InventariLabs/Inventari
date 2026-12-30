from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Any, NoReturn
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.contracts import AuditAction, AuditTargetType, LotStatus
from app.core.db_utils import acquire_advisory_lock
from app.core.exceptions import (
    ForbiddenRejectionError,
    NotFoundException,
    ServiceRejectionError,
)
from app.core.logging import get_logger
from app.core.module_sdk import if_match_holds, stale_edit_refusal
from app.core.public_api import core_api
from app.i18n import Language
from app.i18n.service import get_unit_label, stated_quantity

from . import document_types as dt
from ._document_status_history import record_status_change
from ._document_workflow_helpers import (  # noqa: F401
    _apply_execution_quantities,
    _apply_line_tax_rates,
    _build_partner_snapshot,
    _check_document_period_open,
    _freeze_print_details,
)
from ._lot_parts import without_lot_record
from ._order_side import order_side_async
from ._stock_executor_helpers import (
    _is_a_release_door,
    _receipt_holds_at_async,
    _resolve_lot,
    _write_off_takes_async,
    _WriteOffTake,
    line_source_shelf,
    lock_document_stock_async,
    stands_on_a_module_place,
)
from ._stock_executor_outbound import refuse_another_partners_place
from ._types import Shortfall
from .document_line_resolver import build_document_line, quantities_already_stored
from .document_line_split import insert_sibling_lines_async
from .document_numbering_service import (
    is_temporary_number,
    number_for_date_async,
    temporary_number,
)
from .document_profile_service import get_or_create_profile, resolve_document_currency
from .document_return_service import (
    keep_return_within_left_async,
    keep_the_copy_a_return_async,
    relink_return_lines,
    return_links,
)
from .document_validation_service import (
    validate_lines_async,
    validate_lines_data_async,
    validate_location_async,
    validate_locations_async,
    validate_partner_async,
    validate_unit_prices_async,
)
from .document_value_service import compute_line_values, recompute_document_values
from .inventory_period_service import (
    check_period_not_closed_async,
    check_stock_change_period_open_async,
    is_period_closed,
)
from .line_shelf_life import line_expires_from
from .models import FREE_TEXT_REASON_CODE, Document, DocumentLine, DocumentStatus
from .pre_post_checks import notify_withdrawn_async
from .schemas import DocumentCreate, DocumentUpdate
from .stock_reservation_service import (
    release_for_document_async,
    reserve_for_document_async,
)

if TYPE_CHECKING:
    from app.core.contracts import ItemDTO

logger = get_logger(__name__)


async def get_or_raise(db: AsyncSession, org_id: UUID, doc_id: UUID) -> Document:
    # get_document is imported from document_query_service: going through
    # document_workflow_service would be an import cycle.
    from .document_query_service import get_document

    doc = await get_document(db, org_id, doc_id)
    if not doc:
        raise ServiceRejectionError('document_not_found')
    return doc


async def _get_doc_for_update(db: AsyncSession, org_id: UUID, doc_id: UUID) -> Document:
    """Take the document's row before reading it, for the whole transaction.

    Every status transition enters here, row first and stock after, so two doors meeting
    on one document serialize and each decides on the status the other left.

    The row is re-read into the object, not only locked: a session that read it earlier
    (the approvals gate) would otherwise keep the stale status.
    """
    from .models import Document as DocModel

    result = await db.execute(
        select(DocModel)
        .where(DocModel.id == doc_id, DocModel.organization_id == org_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    doc = result.scalars().first()
    if not doc:
        raise ServiceRejectionError('document_not_found')
    await db.refresh(doc, attribute_names=['lines'])
    return doc


async def _get_doc_to_change(db: AsyncSession, org_id: UUID, doc_id: UUID) -> Document:
    """The document as the page shows it, read under its row lock.

    For an edit or a line's shelf: it waits for a confirm or post in flight and decides
    on the status that one left. The whole document follows, as it is the answer.
    """
    await _get_doc_for_update(db, org_id, doc_id)
    return await get_or_raise(db, org_id, doc_id)


#: The wording of each record-stands-elsewhere refusal for a record on a place
#: a module keeps for itself.
_ON_A_MODULE_PLACE = {
    'document_record_stands_elsewhere': 'document_record_on_a_module_place',
    'document_insufficient_stock_record_elsewhere': (
        'document_insufficient_stock_record_on_a_module_place'
    ),
}


async def _record_stands_elsewhere(
    db: AsyncSession,
    doc: Document,
    item: ItemDTO,
    message_key: str = 'document_record_stands_elsewhere',
    **extra: Any,
) -> ServiceRejectionError:
    """The refusal for a record standing on another shelf than the document's.

    Names the record and both shelves and says what to change. A bare disagreement uses
    the wording every door shares; a shortfall adds numbers through ``message_key`` and
    ``extra``.
    """
    record_shelf_id = item.location_id
    document_shelf_id = doc.source_location_id
    record_shelf = await core_api.locations.get_async(
        db, doc.organization_id, record_shelf_id
    )
    document_shelf = (
        await core_api.locations.get_async(db, doc.organization_id, document_shelf_id)
        if document_shelf_id is not None
        else None
    )
    key = (
        _ON_A_MODULE_PLACE[message_key]
        if stands_on_a_module_place(record_shelf)
        else message_key
    )
    return ServiceRejectionError(
        key,
        item_name=item.name,
        record_shelf=record_shelf.name if record_shelf else str(record_shelf_id),
        document_shelf=(
            document_shelf.name if document_shelf else str(document_shelf_id)
        ),
        **extra,
    )


def _stands_off_the_source(doc: Document, item: ItemDTO) -> bool:
    """True when both shelves are named and they are not the same one."""
    return (
        item.location_id is not None
        and doc.source_location_id is not None
        and item.location_id != doc.source_location_id
    )


async def _refuse_record_off_its_shelf(
    db: AsyncSession, doc: Document, line: DocumentLine, item: ItemDTO | None
) -> None:
    """Refuse confirmation when a cardless record stands off the source.

    A line naming no card reserves nothing (a record that predates its card), so the
    document would be confirmed and then fail at completion, stuck. Refused while still
    a draft.

    A carded record needs no such gate, as its reservation refuses a short shelf. A line
    asking for nothing is ignored.
    """
    if item is None or item.template_id is not None:
        return
    if (line.expected_quantity or Decimal(0)) - (line.done_quantity or Decimal(0)) <= 0:
        return
    if _stands_off_the_source(doc, item):
        raise await _record_stands_elsewhere(db, doc, item)


async def _shelves_below_the_source(
    db: AsyncSession, doc: Document
) -> list[UUID] | None:
    """The shelves under the document's source when that source is a zone (a location
    with locations under it).

    A dispatch, transfer or write-off may name a zone as source; its lines are each
    pinned to a shelf below. Any other source, or a location with nothing under it,
    answers None.
    """
    if doc.source_location_id is None or not (
        dt.is_dispatch(doc.type) or dt.is_transfer(doc.type) or dt.is_scrap(doc.type)
    ):
        return None
    below = await core_api.locations.descendant_ids_async(
        db, doc.organization_id, doc.source_location_id
    )
    return below or None


def _stands_off_the_shelf(item: ItemDTO, shelf: UUID | None) -> bool:
    """True when the record stands on a shelf other than the one the line takes from."""
    return (
        item.location_id is not None and shelf is not None and item.location_id != shelf
    )


async def _reserve_quants_for_doc(db: AsyncSession, doc: Document) -> None:
    """Block the stock the document still expects to take.

    The hold looks where the draw will: the card is the line's, else the record's; the
    shelf the line's own, else the document's source, else the record's. A line naming a
    record but no card holds the record's card stock all the same.

    With a zone source, a dispatch line is first split over the shelves below
    (``_hold_a_zone_line``), and a transfer or write-off line is pinned to its record's
    shelf.

    The quantity is converted from the line's unit to the product's before reserving, as
    execution converts it.

    A transfer or scrap off a shelf holding a receipt's quarantine quantity counts it as
    already held: those are the goods being released. Only the part beyond the hold is
    reserved. The relief is per product and shelf, so two lines cannot lean on the same
    quantity, and a line naming a batch gets none (receipt holds are on batchless
    goods).
    """
    await lock_document_stock_async(db, doc)
    await _reserve_lines_async(db, doc, list(doc.lines))


async def _reserve_lines_async(
    db: AsyncSession, doc: Document, lines: list[DocumentLine]
) -> None:
    """Hold what *lines* of *doc* still expect, as confirmation holds a line.

    The caller has locked the document's stock (``lock_document_stock_async``). Every
    line is weighed before refusing, so one press names every short line.
    """
    below = await _shelves_below_the_source(db, doc)
    receipt_hold_left: dict[tuple[UUID, UUID], Decimal] = {}
    shortages: list[StockShortageError] = []
    for line in lines:
        item = (
            await core_api.items.get_async(db, doc.organization_id, line.item_id)
            if line.item_id
            else None
        )
        template_id = line.product_template_id or (
            item.template_id if item is not None else None
        )
        if template_id is None:
            await _refuse_record_off_its_shelf(db, doc, line, item)
            continue
        needed = await core_api.uoms.to_stock_uom_async(
            db,
            doc.organization_id,
            template_id,
            line.expected_quantity - line.done_quantity,
            line.uom_id,
        )
        if needed <= 0:
            continue
        try:
            if below is not None and line.source_location_id is None:
                if dt.is_transfer(doc.type) or dt.is_scrap(doc.type):
                    await _pin_to_the_records_shelf(db, doc, line, item, below)
                else:
                    await _hold_a_zone_line(
                        db, doc, line, item, template_id, needed, below
                    )
                    continue
            await _hold_line_on_shelf(
                db,
                doc,
                line,
                item,
                template_id=template_id,
                needed=needed,
                receipt_hold_left=receipt_hold_left,
            )
        except StockShortageError as shortage:
            shortages.append(shortage)
    if len(shortages) == 1:
        raise shortages[0]
    if shortages:
        raise StockShortagesError(shortages)


async def _hold_line_on_shelf(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    item: ItemDTO | None,
    *,
    template_id: UUID,
    needed: Decimal,
    receipt_hold_left: dict[tuple[UUID, UUID], Decimal],
) -> None:
    """Reserve *needed* (stock unit) for a line on the shelf the line takes from."""
    shelf = line_source_shelf(line, doc, item)
    covered = Decimal('0')
    if (
        shelf is not None
        and _is_a_release_door(doc)
        and item is not None
        and item.lot_id is None
        and not line.batch_number
        and not line.serial_number
    ):
        key = (template_id, shelf)
        left = receipt_hold_left.get(key)
        if left is None:
            left = await _receipt_holds_at_async(
                db, doc, template_id=template_id, shelf_id=shelf
            )
        covered = min(left, needed)
        receipt_hold_left[key] = left - covered
    to_reserve = needed - covered
    if to_reserve <= 0:
        return
    if dt.is_scrap(doc.type):
        takes = await _write_off_takes_async(
            db,
            doc,
            line,
            item,
            template_id=template_id,
            location_id=shelf,
            quantity=to_reserve,
        )
        expired_blocked = _expired_stock_is_left_out(takes)
        reserved = Decimal('0')
        for take in takes:
            result = await reserve_for_document_async(
                db,
                organization_id=doc.organization_id,
                product_template_id=template_id,
                location_id=shelf,
                needed_qty=take.quantity,
                document_id=doc.id,
                document_line_id=line.id,
                lot_id=take.lot_id,
                batchless=take.batchless,
                undated=take.undated,
                require_active_lot=take.require_active_lot,
            )
            if not result.success:
                available = (
                    covered + reserved + (take.quantity - result.unreserved_quantity)
                )
                if item is not None and _stands_off_the_shelf(item, shelf):
                    _, unit = await _product_and_unit(db, doc, item, template_id)
                    elsewhere = await _record_stands_elsewhere(
                        db,
                        doc,
                        item,
                        'document_insufficient_stock_record_elsewhere',
                        **_shortfall(available, needed, unit),
                    )
                    raise StockShortageError(line, elsewhere)
                raise await _stock_shortage(
                    db,
                    doc,
                    line,
                    item,
                    template_id,
                    available=available,
                    needed=needed,
                    expired_blocked=expired_blocked,
                )
            reserved += take.quantity
        return
    lot_id = await _the_batch_the_door_takes(db, doc, line, item)
    result = await reserve_for_document_async(
        db,
        organization_id=doc.organization_id,
        product_template_id=template_id,
        location_id=shelf,
        needed_qty=to_reserve,
        document_id=doc.id,
        document_line_id=line.id,
        lot_id=lot_id,
        require_active_lot=lot_id is None or not _is_a_release_door(doc),
    )
    if not result.success:
        available = needed - result.unreserved_quantity
        if item is not None and _stands_off_the_shelf(item, shelf):
            _, unit = await _product_and_unit(db, doc, item, template_id)
            elsewhere = await _record_stands_elsewhere(
                db,
                doc,
                item,
                'document_insufficient_stock_record_elsewhere',
                **_shortfall(available, needed, unit),
            )
            raise StockShortageError(line, elsewhere)
        raise await _stock_shortage(
            db,
            doc,
            line,
            item,
            template_id,
            available=available,
            needed=needed,
            shelves=[shelf] if shelf is not None else [],
            expired_blocked=lot_id is None,
        )


def _expired_stock_is_left_out(takes: list[_WriteOffTake]) -> bool:
    """Whether a write-off's draws pass over expired stock they could name.

    False once any draw takes a batch whatever its date, or is narrowed to batchless or
    undated stock: a shortfall there is quantity alone.
    """
    return all(
        take.require_active_lot and not take.batchless and not take.undated
        for take in takes
    )


class StockShortageError(ServiceRejectionError):
    """A confirmation refused for want of stock, saying which line asked for it.

    The envelope's ``lines`` name the line by record and product, not line number, which
    moves when an earlier line is split over shelves.
    """

    def __init__(self, line: DocumentLine, refusal: ServiceRejectionError) -> None:
        super().__init__(
            refusal.key,
            sentence_key=refusal.sentence_key,
            plural=refusal.plural,
            **refusal.kwargs,
        )
        self.line_ref = {
            'item_id': str(line.item_id) if line.item_id else None,
            'product_template_id': (
                str(line.product_template_id) if line.product_template_id else None
            ),
        }

    @property
    def details(self) -> dict[str, object]:
        return {'lines': [self.line_ref]}


class StockShortagesError(ServiceRejectionError):
    """A confirmation refused for want of stock on more than one line.

    Each refusal keeps its own sentence and line reference.
    """

    def __init__(self, refusals: list[StockShortageError]) -> None:
        first = refusals[0]
        self.refusals = refusals
        super().__init__(
            first.key,
            sentence_key=first.sentence_key,
            plural=first.plural,
            **first.kwargs,
        )

    def sentence(self, lang: Language) -> str:
        return '; '.join(refusal.sentence(lang) for refusal in self.refusals)

    @property
    def details(self) -> dict[str, object]:
        return {'lines': [refusal.line_ref for refusal in self.refusals]}


async def _product_and_unit(
    db: AsyncSession, doc: Document, item: ItemDTO | None, template_id: UUID
) -> tuple[str, str]:
    """What a stock refusal calls the goods, and the unit their stock is kept in."""
    template = await core_api.product_templates.get_async(
        db, doc.organization_id, template_id
    )
    name = item.name if item is not None else None
    uom = None
    if template is not None:
        name = name or template.name
        if template.uom_id is not None:
            uom = await core_api.uoms.get_async(
                db, template.uom_id, doc.organization_id
            )
    return name or str(template_id), get_unit_label(uom.symbol) if uom else ''


async def _stock_shortage(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    item: ItemDTO | None,
    template_id: UUID,
    *,
    available: Decimal,
    needed: Decimal,
    shelves: list[UUID] | None = None,
    expired_blocked: bool = True,
) -> StockShortageError:
    """The refusal for a line the shelf cannot cover.

    *expired_blocked* is False for a door that may take expired stock by its named batch
    (write-off, transfer), where a shortfall is quantity alone. Stock other documents
    reserve is stated, so it is not mistaken for goods missing from the shelf.
    """
    product, unit = await _product_and_unit(db, doc, item, template_id)
    if shelves is None:
        shelf = line_source_shelf(line, doc, item)
        shelves = [shelf] if shelf is not None else []
    key = (
        'document_insufficient_stock_expired'
        if expired_blocked
        and await _expired_stock_is_the_shortfall_async(
            db,
            doc,
            template_id,
            shelves,
            available=available,
            needed=needed,
        )
        else 'document_insufficient_stock'
    )
    suffix = f' {unit}' if unit else ''
    if key == 'document_insufficient_stock':
        reserved = await _reserved_by_others_async(db, doc, template_id, shelves)
        if reserved > 0:
            refusal = ServiceRejectionError(
                key,
                sentence_key='document_insufficient_stock_reserved',
                product=product,
                available=stated_quantity(available),
                needed=f'{stated_quantity(needed)}{suffix}',
                missing=f'{stated_quantity(needed - available)}{suffix}',
                reserved=f'{stated_quantity(reserved)}{suffix}',
            )
            return StockShortageError(line, refusal)
    refusal = ServiceRejectionError(
        key,
        product=product,
        available=stated_quantity(available),
        needed=f'{stated_quantity(needed)}{suffix}',
        missing=f'{stated_quantity(needed - available)}{suffix}',
    )
    return StockShortageError(line, refusal)


async def _reserved_by_others_async(
    db: AsyncSession,
    doc: Document,
    template_id: UUID,
    shelves: list[UUID],
) -> Decimal:
    """How much of these goods on these shelves other documents hold."""
    total = Decimal('0')
    own = Decimal('0')
    for shelf in shelves:
        total += await core_api.stock.held_quantity_async(
            db, doc.organization_id, template_id, shelf
        )
        own += await core_api.stock.held_quantity_async(
            db,
            doc.organization_id,
            template_id,
            shelf,
            document_ids=[doc.id],
        )
    return max(total - own, Decimal('0'))


async def _expired_stock_is_the_shortfall_async(
    db: AsyncSession,
    doc: Document,
    template_id: UUID,
    shelves: list[UUID],
    *,
    available: Decimal,
    needed: Decimal,
) -> bool:
    """Whether expired stock is what the refusal leaves out: the shelves hold some and
    counting it would cover the line. Otherwise the quantity is the problem.
    """
    expired = Decimal('0')
    for shelf in shelves:
        rows, _total = await core_api.stock.list_quant_rows_async(
            db,
            doc.organization_id,
            product_template_id=template_id,
            location_id=shelf,
            limit=500,
        )
        expired += sum(
            (
                row.quantity
                for row in rows
                if row.lot_status == LotStatus.EXPIRED.value and row.quantity > 0
            ),
            Decimal('0'),
        )
    return expired > 0 and available + expired >= needed


def _shortfall(available: Decimal, needed: Decimal, unit: str) -> Shortfall:
    """The figures of a stock refusal: what is there, asked and missing, stated as the
    screen states quantities, not at the store's scale (`2.000`).
    """
    suffix = f' {unit}' if unit else ''
    return {
        # The unit is said with the figures that follow it in the sentence:
        # "3 of 5 kg available, 2 kg missing".
        'available': stated_quantity(available),
        'needed': f'{stated_quantity(needed)}{suffix}',
        'missing': f'{stated_quantity(needed - available)}{suffix}',
    }


async def _the_batch_the_door_takes(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    item: ItemDTO | None,
) -> UUID | None:
    """The batch a line names, or the one a transfer record carries; None for neither
    (held by the removal strategy).

    Hold and draw must name the same stock: a dispatch holds a named batch only while
    active. A quarantined batch is never dispatchable, so a transfer holds the batch
    (the line's, else the record's) whatever its state (``_carry_the_records_stock``).
    """
    lot_id = await _resolve_lot(db, doc, line, create_if_missing=False)
    if lot_id is None and dt.is_transfer(doc.type) and item is not None:
        return item.lot_id
    return lot_id


async def _pin_to_the_records_shelf(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    item: ItemDTO | None,
    below: list[UUID],
) -> None:
    """Pin a line from a zone to the shelf its record stands on.

    A transfer or write-off takes exactly the named record, so it is not split; the
    record must stand under the zone.
    """
    if item is None:
        return
    if item.location_id not in {doc.source_location_id, *below}:
        raise await _record_stands_elsewhere(db, doc, item)
    line.source_location_id = item.location_id


async def pin_lines_to_their_records_async(db: AsyncSession, doc: Document) -> None:
    """Under a zone source, have each line take from the shelf its record stands on.

    For a document planned record by record, so confirmation holds the pinned line
    instead of planning it over the zone again.
    """
    below = await _shelves_below_the_source(db, doc)
    if below is None:
        return
    for line in doc.lines:
        if line.item_id is None:
            continue
        item = await core_api.items.get_async(db, doc.organization_id, line.item_id)
        await _pin_to_the_records_shelf(db, doc, line, item, below)
    await db.flush()


async def _hold_a_zone_line(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    item: ItemDTO | None,
    template_id: UUID,
    needed: Decimal,
    below: list[UUID],
) -> None:
    """Split a dispatch line over the shelves under its zone, and hold each share.

    The plan takes the product's records on every shelf of the zone as one list in
    removal order, except shelves at a partner other than the one served, unless the
    zone stands there too (``core_api.locations.zone_shelves_async``). The line keeps
    the first share; each other is a sibling line pinned to its shelf, its item the
    first record drawn there. Each share is then held on its shelf.

    A named record outside the zone, or on such a partner's shelf, is refused. A named
    batch is planned over that batch alone and kept on every share.

    The plan is in the stock unit. A line in another unit that needs splitting is
    refused, as converting shares back would round; one shelf is fine.
    """
    zone = doc.source_location_id
    assert zone is not None, 'a zone split names the zone it splits'
    subtree = [zone, *below]
    if item is not None and item.location_id not in subtree:
        raise await _record_stands_elsewhere(db, doc, item)
    shelves = await core_api.locations.zone_shelves_async(
        db, doc.organization_id, zone, serving_partner_id=doc.partner_id
    )
    if item is not None and item.location_id not in shelves:
        await refuse_another_partners_place(db, doc, item.location_id)
    lot_id = await _resolve_lot(db, doc, line, create_if_missing=False)
    if lot_id is None:
        lot_id = await _the_batch_the_door_takes(db, doc, line, item)
    expired_blocked = lot_id is None or not _is_a_release_door(doc)
    draws = await core_api.stock.plan_draw_async(
        db,
        doc.organization_id,
        template_id,
        None,
        needed,
        any_owner=True,
        by_record=True,
        lot_id=lot_id,
        require_active_lot=expired_blocked,
        among_shelves=shelves,
        expires_from=await line_expires_from(db, doc.organization_id, line.meta_data),
    )
    taken = sum((draw.consumed for draw in draws), Decimal('0'))
    if taken < needed:
        raise await _stock_shortage(
            db,
            doc,
            line,
            item,
            template_id,
            available=taken,
            needed=needed,
            shelves=shelves,
            expired_blocked=expired_blocked,
        )
    shares: dict[UUID, tuple[UUID, Decimal]] = {}
    for draw in draws:
        shelf, record_id = draw.location_id, draw.record_id
        assert shelf is not None and record_id is not None  # a plan by record
        first_record, quantity = shares.get(shelf, (record_id, Decimal('0')))
        shares[shelf] = (first_record, quantity + draw.consumed)
    in_stock_unit = needed == line.expected_quantity - line.done_quantity
    if len(shares) > 1 and not in_stock_unit:
        raise ServiceRejectionError(
            'document_zone_split_needs_stock_unit',
            item_name=item.name if item is not None else str(template_id),
        )

    (first_shelf, (first_record, first_quantity)), *rest = shares.items()
    taken_elsewhere = sum((q for _, (_, q) in rest), Decimal('0'))
    line.source_location_id = first_shelf
    line.item_id = first_record
    line.quantity -= taken_elsewhere
    line.expected_quantity -= taken_elsewhere
    compute_line_values(line)
    clones = await insert_sibling_lines_async(
        db,
        doc,
        line,
        [
            {
                'source_location_id': shelf,
                'item_id': record_id,
                'quantity': quantity,
                'expected_quantity': quantity,
                'done_quantity': Decimal('0'),
                'batch_number': line.batch_number,
            }
            for shelf, (record_id, quantity) in rest
        ],
    )
    holds = [(line, first_record, first_quantity)]
    holds += [
        (clone, record_id, quantity)
        for clone, (_, (record_id, quantity)) in zip(clones, rest, strict=True)
    ]
    for hold_line, record_id, quantity in holds:
        record = await core_api.items.get_async(db, doc.organization_id, record_id)
        await _hold_line_on_shelf(
            db,
            doc,
            hold_line,
            record,
            template_id=template_id,
            needed=quantity,
            receipt_hold_left={},
        )


def _unpin_the_lines(doc: Document) -> None:
    """Forget the shelves the lines were pinned to, once their holds are let go.

    A pin lasts only with its hold, so a document returned to draft or cancelled plans
    the zone again on the next confirmation. Split lines stay.
    """
    for line in doc.lines:
        line.source_location_id = None


async def _release_quants_for_doc(db: AsyncSession, doc: Document) -> None:
    # Completion releases first and executes after: locked here, the
    # document holds its stock before the first reservation row changes.
    await lock_document_stock_async(db, doc)
    await release_for_document_async(
        db,
        organization_id=doc.organization_id,
        document_id=doc.id,
    )


async def _currency_from_named_order_lines_async(
    db: AsyncSession, org_id: UUID, lines: list[Any]
) -> str | None:
    """The single currency the order lines a document names are written in.

    A receipt loading an order's lines copies its unit prices, so stamping the
    organization's currency would relabel them unconverted. A one-screen post passes no
    currency, so it is read from the named order lines. Mixed or absent currencies leave
    the organization's.
    """
    po_line_ids = [line.source_po_line_id for line in lines if line.source_po_line_id]
    if not po_line_ids:
        return None
    orders = await order_side_async(db, org_id)
    if orders is None:
        return None
    currencies = await orders.get_currencies_for_lines_async(db, org_id, po_line_ids)
    distinct = {currency for currency in currencies.values() if currency}
    return distinct.pop() if len(distinct) == 1 else None


async def document_of_press(
    db: AsyncSession, org_id: UUID, post_key: str
) -> Document | None:
    """The document a press already made, or ``None`` for a press not seen yet.

    ``post_key`` names one press of a screen; a repeat (double click, retry) is answered
    with what the first wrote. The lock makes the second wait for the first's commit and
    holds to the transaction's end, so write the key on the new document before then.
    """
    await acquire_advisory_lock(db, f'document_post_key:{org_id}:{post_key}')
    return (
        await db.execute(
            select(Document)
            .where(Document.organization_id == org_id, Document.post_key == post_key)
            .options(selectinload(Document.lines))
        )
    ).scalar_one_or_none()


async def create_document(
    db: AsyncSession,
    org_id: UUID,
    data: DocumentCreate,
    user_id: UUID,
    *,
    currency: str | None = None,
    stock_already_applied: bool = False,
    post_key: str | None = None,
    created_by_module: str | None = None,
    quantities_are_stored: bool = False,
    requested_by: UUID | None = None,
) -> Document:
    """Create a DRAFT document.

    ``post_key`` names the press, as on ``post_new_document``: saving again under it
    returns the first save's draft.

    ``currency`` is for documents built from one already priced elsewhere (a receipt
    from a purchase order), so amounts are not relabelled unconverted. It is not a
    request field: clients do not set it.

    ``stock_already_applied`` marks a record of a movement another module already made,
    so confirming and completing leave the shelves alone.

    ``created_by_module`` names the module creating through ``warehouse_api``; only that
    module may later change its lines or cancel it through that API.

    ``quantities_are_stored`` is for copies: quantities are not held to the unit's step
    again.

    ``requested_by`` names who asked for the goods on the request screen. Its lines
    carry no price and none is asked for: the asker sees no prices.
    """
    from . import document_types as dt
    from .document_type_config_service import get_type_config

    if post_key:
        made = await document_of_press(db, org_id, post_key)
        if made is not None:
            return made

    # A document born into a closed month could never be confirmed, updated or
    # cancelled, so refuse it here, where the date can still be changed.
    await check_period_not_closed_async(
        db,
        org_id,
        data.scheduled_date or await core_api.organizations.today_async(db, org_id),
    )

    # The per-type configuration fills default locations and can require a partner on a
    # type the Core rules leave optional.
    type_config = await get_type_config(db, org_id, dt.normalize(data.type))
    if type_config:
        data.source_location_id = (
            data.source_location_id or type_config.default_source_location_id
        )
        data.target_location_id = (
            data.target_location_id or type_config.default_target_location_id
        )

    # IN and OUT require a partner only with the partners module on: with it off the UI
    # hides the field. Empty enabled_modules = all on.
    partner_required = dt.requires_partner(data.type) or bool(
        type_config and type_config.require_partner
    )
    if partner_required and not data.partner_id:
        org = await core_api.organizations.get_async(db, org_id)
        enabled = set(org.enabled_modules or []) if org else set()
        if not enabled or 'partners' in enabled:
            # No partner is named yet, so its role is unknown: a receipt can
            # be a customer's return and an issue a return to a supplier.
            raise ServiceRejectionError('document_type_requires_partner')

    await validate_locations_async(
        db,
        org_id,
        data.type,
        data.source_location_id,
        data.target_location_id,
    )
    partner = None
    if data.partner_id:
        # Kept, not discarded: the journal entry below names the partner, and
        # the row has just been read to validate it.
        partner = await validate_partner_async(db, org_id, data.partner_id, data.type)
    if data.reason_code is not None and not dt.is_scrap(data.type):
        raise ServiceRejectionError('document_reason_scrap_only')
    if dt.is_scrap(data.type):
        _require_scrap_reason(data.reason_code, data.notes)
    await validate_lines_async(db, org_id, data)
    if requested_by is None:
        await validate_unit_prices_async(db, org_id, data.lines, data.type)

    # Before the document: the header's currency and tax rule come from the profile,
    # which must exist for the first document too.
    profile = await get_or_create_profile(db, org_id)
    currency = (
        currency
        or await _currency_from_named_order_lines_async(db, org_id, data.lines)
        or await resolve_document_currency(db, org_id, profile)
    )
    doc = Document(
        organization_id=org_id,
        type=data.type,
        status=DocumentStatus.DRAFT.value,
        partner_id=data.partner_id,
        source_location_id=data.source_location_id,
        target_location_id=data.target_location_id,
        scheduled_date=data.scheduled_date,
        notes=data.notes,
        external_reference=data.external_reference,
        meta_data=data.meta_data or None,
        reason_code=data.reason_code.value if data.reason_code else None,
        created_by=user_id,
        currency=currency,
        stock_already_applied=stock_already_applied,
        post_key=post_key,
        created_by_module=created_by_module,
        requested_by=requested_by,
    )
    for i, line_data in enumerate(data.lines, 1):
        doc.lines.append(
            await build_document_line(
                line_data,
                i,
                currency=currency,
                db=db,
                org_id=org_id,
                document_type=data.type,
                quantity_is_stored=quantities_are_stored,
            )
        )
    await _apply_line_tax_rates(db, org_id, profile, doc.lines)
    # A draft carries an identifier, not a register number; the number is drawn at
    # confirmation (confirm_document), so discarded drafts cost nothing.
    doc.number = temporary_number()
    db.add(doc)
    await db.flush()
    record_status_change(
        db,
        doc,
        DocumentStatus.DRAFT.value,
        changed_by=user_id,
        changed_at=doc.created_at,
    )
    recompute_document_values(doc)
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=doc.id,
        snapshot={
            'number': doc.number,
            'type': doc.type,
            'partner_id': str(doc.partner_id) if doc.partner_id else None,
            # Who the goods come from, in the word the register prints: an id
            # is not an answer to that question months later.
            'partner_name': partner.name if partner else None,
            **({'module': created_by_module} if created_by_module else {}),
        },
    )
    await db.flush()
    await db.refresh(doc, attribute_names=['lines'])
    return doc


async def _copy_date_async(
    db: AsyncSession, org_id: UUID, planned: date | None
) -> date | None:
    """The date a copy carries: the original's, unless its month is closed.

    A closed one gives way to today. A closed current month leaves no date, so the
    refusal points to whoever may reopen it.
    """
    if planned is not None and not await is_period_closed(db, org_id, planned):
        return planned
    today = await core_api.organizations.today_async(db, org_id)
    await check_stock_change_period_open_async(db, org_id, today)
    return today if planned is not None else None


async def duplicate_document(
    db: AsyncSession,
    org_id: UUID,
    source_doc_id: UUID,
    user_id: UUID,
) -> Document:
    """Create a new DRAFT document as a copy of ``source_doc_id``.

    Copies type, partner, locations, scheduled_date (today when its month is closed),
    notes, external_reference, currency, scrap or return reason, modules' ``meta_data``
    and all lines (expected_quantity, template, name/brand/barcode, uom, batch, serial,
    expiry, unit_price, tax_rate, ``meta_data``). Done quantities are not copied. The
    copy is a DRAFT with its own identifier whatever the source's status; its number is
    drawn at confirmation.

    A copy of a return is a return of the same document, refused when that has too
    little left. A correction is not copied: write another from the corrected document.
    """
    source = await get_or_raise(db, org_id, source_doc_id)
    await db.refresh(source, attribute_names=['lines'])

    from . import document_types as dt
    from .schemas import DocumentCreate, DocumentLineCreate

    if dt.is_correction(source.type):
        raise ServiceRejectionError('document_correction_not_duplicable')

    # A receipt line copies the product only: its record is decided on arrival. Lines
    # that take goods off a shelf keep their record, as do receipt lines with no
    # product, since confirming requires one. A record deleted since is dropped, and
    # confirming names the line.
    named_records = {
        line.item_id
        for line in source.lines
        if line.item_id
        and (dt.requires_stock_row(source.type) or not line.product_template_id)
    }
    live_records = (
        await core_api.items.existing_ids_async(db, org_id, named_records)
        if named_records
        else set()
    )
    line_copies = [
        DocumentLineCreate.carrying(
            item_id=line.item_id if line.item_id in live_records else None,
            product_template_id=line.product_template_id,
            name=line.name,
            brand=line.brand,
            barcode=line.barcode,
            sku=line.sku,
            expected_quantity=line.expected_quantity,
            uom_id=line.uom_id,
            batch_number=line.batch_number,
            serial_number=line.serial_number,
            expiry_date=line.expiry_date,
            notes=line.notes,
            unit_price=line.unit_price,
            tax_rate=line.tax_rate,
            # The lots a receiving session recorded belong to that delivery.
            meta_data=without_lot_record(line.meta_data),
        )
        for line in source.lines
    ]
    data = DocumentCreate(
        type=source.type,
        partner_id=source.partner_id,
        source_location_id=source.source_location_id,
        target_location_id=source.target_location_id,
        scheduled_date=await _copy_date_async(db, org_id, source.scheduled_date),
        notes=source.notes,
        external_reference=source.external_reference,
        lines=line_copies,
        # Only a scrap takes its reason through the create schema; a return's
        # reason is a code of its own, copied below.
        reason_code=source.reason_code if dt.is_scrap(source.type) else None,
        meta_data=source.meta_data,
    )
    copy = await create_document(
        db,
        org_id,
        data,
        user_id,
        currency=source.currency,
        quantities_are_stored=True,
    )
    if source.reason_code and not dt.is_scrap(source.type):
        copy.reason_code = source.reason_code
        await db.flush()
    await keep_the_copy_a_return_async(db, org_id, copy, source)
    return copy


def _require_scrap_reason(reason_code: str | None, notes: str | None) -> None:
    """Refuse a scrap that does not say why the goods are written off.

    Also for scrap from scripts, phone flows and modules, which the month-end grouping
    by reason needs. OTHER names no reason, so the note is required.
    """
    if reason_code is None or (
        reason_code == FREE_TEXT_REASON_CODE and not (notes or '').strip()
    ):
        raise ServiceRejectionError('document_scrap_reason_required')


def _write_scrap_reason(doc: Document, data: DocumentUpdate, sent: set[str]) -> None:
    """Write the reason a scrap draft was sent with; any other type refuses it.

    Checked against what the scrap will hold, so clearing the reason, or the note an
    OTHER needs, is refused as on create.
    """
    from . import document_types as dt

    if dt.is_scrap(doc.type):
        _require_scrap_reason(
            data.reason_code if 'reason_code' in sent else doc.reason_code,
            data.notes if 'notes' in sent else doc.notes,
        )
    if 'reason_code' not in sent:
        return
    if not dt.is_scrap(doc.type):
        raise ServiceRejectionError('document_reason_scrap_only')
    doc.reason_code = data.reason_code.value if data.reason_code else None


async def _apply_header_fields_async(
    db: AsyncSession,
    org_id: UUID,
    doc: Document,
    data: DocumentUpdate,
    sent: set[str],
) -> None:
    """Write the header fields the payload carried, and only those (AGENTS.md §2b): a
    named null clears, an absent key leaves the column alone, and a column that may not
    be empty is refused by name before anything is written.
    """
    from . import document_types as dt

    _write_scrap_reason(doc, data, sent)
    if 'partner_id' in sent:
        if data.partner_id is None:
            if await _partner_required_async(db, org_id, doc.type):
                _refuse_cleared(['partner_id'])
            doc.partner_id = None
        else:
            await validate_partner_async(db, org_id, data.partner_id, doc.type)
            doc.partner_id = data.partner_id
    if 'source_location_id' in sent:
        if data.source_location_id is None:
            if dt.requires_source(doc.type):
                _refuse_cleared(['source_location_id'])
            doc.source_location_id = None
        else:
            await validate_location_async(db, org_id, data.source_location_id)
            doc.source_location_id = data.source_location_id
    if 'target_location_id' in sent:
        if data.target_location_id is None:
            if dt.requires_target(doc.type):
                _refuse_cleared(['target_location_id'])
            doc.target_location_id = None
        else:
            await validate_location_async(db, org_id, data.target_location_id)
            doc.target_location_id = data.target_location_id
    if 'scheduled_date' in sent and data.scheduled_date != doc.scheduled_date:
        await _file_under_async(db, org_id, doc, data.scheduled_date)
    if 'notes' in sent:
        doc.notes = data.notes
    if 'external_reference' in sent:
        doc.external_reference = data.external_reference
    if 'meta_data' in sent:
        doc.meta_data = data.meta_data or None


async def _file_under_async(
    db: AsyncSession, org_id: UUID, doc: Document, day: date | None
) -> None:
    """Date *doc* *day*. A numbered document is filed under its number's period, so
    moving or clearing the date re-files the number; an unnumbered draft takes its
    number at confirmation.
    """
    doc.scheduled_date = day
    if is_temporary_number(doc.number):
        return
    from .document_type_config_service import get_type_config

    type_config = await get_type_config(db, org_id, dt.normalize(doc.type))
    doc.number = await number_for_date_async(
        db,
        org_id,
        doc.type,
        doc.number,
        type_config.sequence_format if type_config else None,
        day,
    )


def planned_date_meta(day: date | None) -> dict[str, dict[str, object]]:
    """The ``meta_data`` of a module's document whose date is only its plan."""
    return {'warehouse': {'planned_date': day.isoformat() if day else None}}


def is_dated_as_planned(doc: Document) -> bool:
    """Whether the module's planned day is still the date: nobody chose another."""
    own = (doc.meta_data or {}).get('warehouse')
    if doc.created_by_module is None or not isinstance(own, dict):
        return False
    day = doc.scheduled_date
    return 'planned_date' in own and own['planned_date'] == (
        day.isoformat() if day else None
    )


async def _date_as_completed_async(
    db: AsyncSession, org_id: UUID, doc: Document
) -> None:
    """File a document being completed under the day its goods can have moved.

    That is the organization's today for a date still to come, and for one that is
    only a plan. Another past date stays. The month of today has to be open.
    """
    today = await core_api.organizations.today_async(db, org_id)
    day = doc.scheduled_date
    if not is_dated_as_planned(doc) and (day is None or day <= today):
        return
    if day != today:
        await _file_under_async(db, org_id, doc, today)
    await _check_document_period_open(db, org_id, doc)


def _refuse_cleared(fields: list[str]) -> NoReturn:
    """Refuse a named null on a column this document may not leave empty: a structured
    400 naming the field, the sentence the putaway rule uses (AGENTS.md §2b).
    """
    raise ServiceRejectionError(
        'field_cannot_be_cleared', fields=', '.join(sorted(fields))
    )


async def _partner_required_async(
    db: AsyncSession, org_id: UUID, doc_type: str
) -> bool:
    """Whether this document may not stand without a partner — the same
    question create asks, so a null reaching update answers it the same way."""
    from . import document_types as dt
    from .document_type_config_service import get_type_config

    type_config = await get_type_config(db, org_id, dt.normalize(doc_type))
    if not (
        dt.requires_partner(doc_type) or (type_config and type_config.require_partner)
    ):
        return False
    org = await core_api.organizations.get_async(db, org_id)
    enabled = set(org.enabled_modules or []) if org else set()
    # With the partners module off the UI hides the field, so blocking here
    # would deadlock the flow. Empty enabled_modules = all on.
    return not enabled or 'partners' in enabled


# ``update_document`` logs keys cut from the update payload; the snapshot-key exporter
# reads this declaration (backend/scripts/export_audit_snapshot_keys.py).
AUDIT_PAYLOAD_SCHEMA = ('DocumentUpdate', 'Document')


async def update_document(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    data: DocumentUpdate,
    user_id: UUID,
    *,
    if_match: str | None = None,
) -> Document:
    """Edit a draft's header and lines.

    ``if_match`` is the ETag of the copy edited (``app.core.edit_version``): a stale
    version is refused before anything else. The UPDATE carries the version in its WHERE
    clause, so a save landing in between is refused too.
    """
    doc = await _get_doc_to_change(db, org_id, doc_id)
    if not if_match_holds(if_match, doc.version):
        last = await core_api.audit_log.list_for_target_async(
            db, org_id, AuditTargetType.DOCUMENT, doc.id, limit=1
        )
        raise stale_edit_refusal(
            version=doc.version,
            updated_at=doc.updated_at,
            changed_by=last[0].user_id if last else None,
        )
    await _check_document_period_open(db, org_id, doc)
    if doc.status != DocumentStatus.DRAFT.value:
        raise ServiceRejectionError('document_update_status')
    # Lines are rows of their own, so a line-only edit must still move the header's
    # version.
    doc.updated_at = datetime.now(UTC)

    # Presence decides, not truthiness (AGENTS.md §2b): a null clears, an absent key
    # leaves the column alone.
    sent = data.model_fields_set

    if doc.type == 'CORRECTION':
        if 'notes' in sent:
            doc.notes = data.notes
        # Another module's fields are not the correction's business content,
        # so a module may still require one here.
        if 'meta_data' in sent:
            doc.meta_data = data.meta_data or None
        # Everything else is locked on a correction, and carrying the key at all, even
        # as null, is the attempt.
        set_forbidden = [
            k
            for k in (
                'partner_id',
                'source_location_id',
                'target_location_id',
                'scheduled_date',
                'external_reference',
                'lines',
            )
            if k in sent
        ]
        if set_forbidden:
            raise ServiceRejectionError(
                'document_correction_locked', fields=', '.join(set_forbidden)
            )
        await core_api.audit_log.log_action_async(
            db,
            organization_id=org_id,
            user_id=user_id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.DOCUMENT,
            target_id=doc.id,
            snapshot={
                'number': doc.number,
                'type': doc.type,
                'fields': sorted(sent & {'notes', 'meta_data'}),
            },
        )
        await db.flush()
        await db.refresh(doc, attribute_names=['lines'])
        return doc

    # A draft dated into a closed month could be neither confirmed nor edited
    # again, so the edit is refused as creating one is.
    if data.scheduled_date is not None:
        await check_period_not_closed_async(db, org_id, data.scheduled_date)

    await _apply_header_fields_async(db, org_id, doc, data, sent)

    if 'lines' in sent:
        if data.lines is None:
            _refuse_cleared(['lines'])
        await validate_lines_data_async(db, org_id, data.lines, doc.type)
        await validate_unit_prices_async(db, org_id, data.lines, doc.type)
        # A return's lines give back lines of its original, and the form
        # does not send that link: read it before the lines are rewritten.
        a_return = getattr(doc, 'return_of_id', None)
        a_correction = doc.corrects_document_id and dt.is_transfer(doc.type)
        links = return_links(doc.lines) if a_return or a_correction else []
        are_stored = quantities_already_stored(doc.lines, data.lines)
        doc.lines.clear()
        await db.flush()
        profile = await get_or_create_profile(db, org_id)
        # Lines are priced in the document's currency and nothing converts them, so it
        # is not re-stamped; without one, the profile's applies.
        doc.currency = doc.currency or await resolve_document_currency(
            db, org_id, profile
        )
        currency = doc.currency
        for i, (line_data, is_stored) in enumerate(
            zip(data.lines, are_stored, strict=True), 1
        ):
            doc.lines.append(
                await build_document_line(
                    line_data,
                    i,
                    document_id=doc.id,
                    currency=currency,
                    db=db,
                    org_id=org_id,
                    document_type=doc.type,
                    quantity_is_stored=is_stored,
                )
            )
        await _apply_line_tax_rates(db, org_id, profile, doc.lines)
        if links:
            relink_return_lines(links, doc.lines)
            await db.flush()
            await keep_return_within_left_async(db, org_id, doc)

    recompute_document_values(doc)
    # The header and the lines are the record's business content: what the
    # editor changed is the entry's whole point, so the sent keys travel.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=doc.id,
        snapshot={
            'number': doc.number,
            'type': doc.type,
            'fields': sorted(sent),
        },
    )
    await db.flush()
    await db.refresh(doc, attribute_names=['lines'])
    return doc


async def _received_in_open_session_async(
    db: AsyncSession, org_id: UUID, line_id: UUID
) -> bool:
    """Whether a receiving session still open has already received this line.

    Its shelf is where the goods were put, so re-aiming it would book stock on a shelf
    they are not on.
    """
    from .models import WmsPickLine, WmsPickSession

    received = await db.scalar(
        select(WmsPickLine.id)
        .join(WmsPickSession, WmsPickSession.id == WmsPickLine.session_id)
        .where(
            WmsPickLine.document_line_id == line_id,
            WmsPickLine.status.in_(['picked', 'short']),
            WmsPickSession.organization_id == org_id,
            WmsPickSession.status.in_(['active', 'paused']),
        )
        .limit(1)
    )
    return received is not None


async def set_line_target_async(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    line_id: UUID,
    target_location_id: UUID | None,
    user_id: UUID,
) -> Document:
    """Name (or clear) the shelf one receipt line will land on.

    Receipts only: dispatch and transfer lines name shelves goods leave. Open to DRAFT
    and CONFIRMED, closed once the goods are booked. The shelf must be a real, listed
    one in this organization, checked as for a rule's or document's target.
    """
    from . import document_types as dt

    doc = await _get_doc_to_change(db, org_id, doc_id)
    await _check_document_period_open(db, org_id, doc)
    if not dt.is_receipt(doc.type):
        raise ServiceRejectionError('line_target_receipt_only')
    if doc.status not in (DocumentStatus.DRAFT.value, DocumentStatus.CONFIRMED.value):
        raise ServiceRejectionError('document_update_status')

    line = next((line for line in doc.lines if line.id == line_id), None)
    if line is None:
        from app.core.exceptions import NotFoundException

        raise NotFoundException('document_line')
    if await _received_in_open_session_async(db, org_id, line.id):
        raise ServiceRejectionError('line_target_already_received')

    if target_location_id is not None:
        await validate_location_async(
            db,
            org_id,
            target_location_id,
            internal_only=True,
            active_only=True,
        )
    old_target = line.target_location_id
    line.target_location_id = target_location_id
    # Also write the header, so the version moves and an edit form opened earlier cannot
    # save over the shelf.
    doc.updated_at = datetime.now(UTC)
    # Naming the shelf is a planning decision somebody made: the log keeps
    # both shelves, because the answer "somewhere else" is not one.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=doc.id,
        snapshot={
            'number': doc.number,
            'type': doc.type,
            'fields': ['target_location_id'],
            'line_id': str(line_id),
            'old_target_location_id': str(old_target) if old_target else None,
            'new_target_location_id': (
                str(target_location_id) if target_location_id else None
            ),
        },
    )
    await db.flush()
    await db.refresh(doc, attribute_names=['lines'])
    return doc


#: Where a module's fields may still change: before the goods are booked, so a confirmed
#: document can receive the field a pre-post check waits for.
_FIELDS_OPEN = frozenset(
    {
        DocumentStatus.DRAFT.value,
        DocumentStatus.PENDING_APPROVAL.value,
        DocumentStatus.CONFIRMED.value,
    }
)


async def set_module_meta_data_async(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    module: str,
    values: dict[str, Any],
    user_id: UUID,
    *,
    line_id: UUID | None = None,
) -> Document:
    """Write one module's own fields on a document, or on one of its lines.

    Only *module*'s key changes; empty *values* remove it. The row is taken first, so
    two modules do not lose each other's key. Flushes; the caller commits.
    """
    doc = await _get_doc_for_update(db, org_id, doc_id)
    await _check_document_period_open(db, org_id, doc)
    if doc.status not in _FIELDS_OPEN:
        raise ServiceRejectionError('document_fields_closed')
    target: Document | DocumentLine = doc
    if line_id is not None:
        line = next((line for line in doc.lines if line.id == line_id), None)
        if line is None:
            raise NotFoundException('document_line')
        target = line
    meta = dict(target.meta_data or {})
    if values:
        meta[module] = values
    else:
        meta.pop(module, None)
    # A new dict, not the old one changed in place: the column is plain
    # JSONB, so only an assignment marks it as changed.
    target.meta_data = meta or None
    # A line's fields leave the header untouched; writing it moves the
    # document's version, as every other change of the document does.
    doc.updated_at = datetime.now(UTC)
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=doc.id,
        snapshot={
            'number': doc.number,
            'type': doc.type,
            'fields': ['meta_data'],
            'module': module,
            'line_id': str(line_id) if line_id else None,
        },
    )
    await db.flush()
    return doc


async def delete_document(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    user_id: UUID | None = None,
    *,
    may_manage: bool,
) -> None:
    # Under the row's lock, as a confirm takes it: a delete that read DRAFT
    # before a confirm committed would remove the confirmed document.
    doc = await _get_doc_for_update(db, org_id, doc_id)
    # Only a draft may be deleted; a cancelled document is an act that happened.
    if doc.status != DocumentStatus.DRAFT.value:
        raise ServiceRejectionError('document_delete_status')
    # A draft sent back for rework keeps its register number; deleting it would leave a
    # hole, so it is cancelled instead.
    if not is_temporary_number(doc.number):
        raise ServiceRejectionError('document_delete_numbered')
    # A member may discard only their own typed draft. A backorder (goods owed), a
    # module's document, a record of applied stock and others' drafts stay a manager's.
    is_own_typed_draft = (
        doc.created_by == user_id
        and doc.backorder_id is None
        and doc.created_by_module is None
        and not doc.stock_already_applied
    )
    if not may_manage and not is_own_typed_draft:
        raise ForbiddenRejectionError('insufficient_permissions')
    # Somebody is waiting for it: cancelled, it stays on their list and says so.
    if doc.requested_by not in (None, user_id):
        raise ServiceRejectionError('document_delete_requested')

    # Modules drop what they keep about it (an open approval request). Defence in depth:
    # a draft is never held.
    await notify_withdrawn_async(db, org_id, doc_id, user_id)

    # The record itself is about to be gone: the number has to travel in the
    # snapshot, or the entry answers an id nobody can look up.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.HARD_DELETE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=doc.id,
        snapshot={
            'number': doc.number,
            'type': doc.type,
            'status': doc.status,
        },
    )
    await db.delete(doc)
    await db.flush()
