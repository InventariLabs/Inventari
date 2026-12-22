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
    # Direct import — the local import of document_workflow_service
    # masked a real import cycle (workflow_service -> _document_workflow_crud
    # -> workflow_service). get_document lives in document_query_service.
    from .document_query_service import get_document

    doc = await get_document(db, org_id, doc_id)
    if not doc:
        raise ServiceRejectionError('document_not_found')
    return doc


async def _get_doc_for_update(db: AsyncSession, org_id: UUID, doc_id: UUID) -> Document:
    """Take the document's row before reading it, for the whole transaction.

    Every status transition goes through this door, in the same order —
    the row first, the stock after — so two doors meeting on one document
    serialize here, and each decides on the status the other left behind
    rather than on one that is already gone.

    The row is read into the object again, not only locked: a session that
    had read the document earlier (the approvals gate reads its state before
    it releases it) would otherwise get back the instance it holds, with the
    status from before the lock was granted.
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

    For a door that decides on the status and then writes: an edit or a
    line's shelf takes the row the way a transition does, so it waits for a
    confirm or a post in flight and decides on the status that one left.
    The whole document follows, because the answer is the page's document.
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

    It names the record and both shelves, and says what to change. A bare
    disagreement uses the one wording every door shares; a shortfall adds
    its numbers through ``message_key`` and ``extra``.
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

    A line that names no card reserves nothing — and a record that predates
    its card is exactly such a line, so confirmation passed it unheard. The
    door that adopts the card at completion then takes the goods from the
    document's source while the opening balance posts them where the record
    stands, and with the two shelves named and different that document could
    only die mid-flight: confirmed, refused at completion, stuck. The refusal
    belongs here, while the document is still a draft the reader can fix —
    point it at the shelf the record stands on, or move the record.

    A carded record needs no such gate: its line reserves against the card
    at the source, and the reservation itself refuses a short shelf. A line
    that asks for nothing takes nothing, so it is nobody's disagreement.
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
    """The shelves under the document's source when that source is a zone.

    A dispatch or a transfer may name a zone, a location with locations
    under it, as its source. Its lines then take from the shelves below —
    each line on the shelf its share is drawn from. Any other source is an
    exact shelf and answers None, as does a location with nothing under it.
    """
    if doc.source_location_id is None or not (
        dt.is_dispatch(doc.type) or dt.is_transfer(doc.type)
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

    The hold looks where the draw will: the card is the line's, else the
    record's, and the shelf is the line's own shelf, else the document's
    source, else the shelf the record stands on. A write-off names the
    place it scraps from like any stock-taking document; a record-only
    line on an older draft still holds the shelf it stands on.
    A line naming a record but no card holds the record's card stock all
    the same.

    When the document's source is a zone, a dispatch line is first split over
    the shelves below it (``_hold_a_zone_line``), and a transfer line is
    pinned to the shelf its record stands on; either way each line then holds
    on the shelf it is pinned to.

    The line may be written in the supplier's unit; the stock it reserves
    against is kept in the product's, and execution converts before it takes
    anything. Reserving the line's own number put the two steps on different
    scales: half a kilo asked for in grams read as five hundred kilos, so
    confirmation refused a dispatch the shelf could cover — or, the other way
    round, a kilo written as one blocked a thousandth of what would leave.

    A transfer or a scrap off a shelf that holds a receipt's quarantine
    quantity may count that quantity as already held: it is the goods the
    door releases, so reserving it again would find nothing free and refuse
    the release. Only the part beyond the receipt's hold is reserved, which
    keeps ordinary stock protected exactly as any other document's is. The
    relief is per product and shelf, so two lines of one document cannot
    both lean on the same held quantity; a line naming a batch gets none of
    it, because a receipt's hold is on batchless goods.
    """
    await lock_document_stock_async(db, doc)
    await _reserve_lines_async(db, doc, list(doc.lines))


async def _reserve_lines_async(
    db: AsyncSession, doc: Document, lines: list[DocumentLine]
) -> None:
    """Hold what *lines* of *doc* still expect, as confirmation holds a line.

    The caller has locked the document's stock (``lock_document_stock_async``).
    Every line is weighed before the refusal goes out, so one press names
    every line the shelf cannot cover rather than stopping at the first.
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
                if dt.is_transfer(doc.type):
                    await _pin_a_transfer_line(db, doc, line, item, below)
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

    False once any draw takes a batch whatever its date, or is narrowed to
    batchless or undated stock: a shortfall there is quantity alone.
    """
    return all(
        take.require_active_lot and not take.batchless and not take.undated
        for take in takes
    )


class StockShortageError(ServiceRejectionError):
    """A confirmation refused for want of stock, saying which line asked for it.

    The envelope's ``lines`` name the refused line by its record and its
    product, which a screen holding an unsaved draft can match: line numbers
    move when an earlier line is split over shelves.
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

    Each refusal keeps its own sentence in the reader's language and its own
    line reference, so the envelope names every short line in one answer
    instead of stopping at the first.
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

    *expired_blocked* is False for a door that may take expired stock by its
    named batch (a write-off or a transfer): there the expired stock was
    counted in what the draw could take, so a shortfall is quantity alone.
    When other documents reserve part of the stock, the refusal says how much
    is reserved, so the missing number is not mistaken for goods that are not
    on the shelf.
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
    """Whether stock past its date is what the refusal leaves out.

    Only if the shelves hold expired stock and counting it in would cover the
    line: when the goods would still be short with it, the quantity is the
    problem whatever their date.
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
    """The figures of a stock refusal: what is there, what was asked, what is missing.

    The numbers enter a translated sentence a person reads beside the
    screen's own quantities, so they are stated the way the screen states
    them — the store's scale (`2.000`) is not a number anybody typed.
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
    """The batch a line names, or the one a transfer record carries.

    A line naming a batch holds that batch, so the hold and the draw the
    door makes at completion name the same stock. A dispatch holds a named
    batch only while it is active, as the draw does. A quarantined batch is
    never dispatchable, so a transfer takes the batch it names whatever its
    state (``_carry_the_records_stock``) and holds it on the same terms: the
    line's batch, else the record's own. A line naming no batch answers None
    and holds by the removal strategy.
    """
    lot_id = await _resolve_lot(db, doc, line, create_if_missing=False)
    if lot_id is None and dt.is_transfer(doc.type) and item is not None:
        return item.lot_id
    return lot_id


async def _pin_a_transfer_line(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    item: ItemDTO | None,
    below: list[UUID],
) -> None:
    """Pin a transfer line from a zone to the shelf its record stands on.

    A transfer moves exactly the record its line names, so it needs no split:
    the record must stand under the zone, and the line takes from its shelf.
    """
    if item is None:
        return
    if item.location_id not in {doc.source_location_id, *below}:
        raise await _record_stands_elsewhere(db, doc, item)
    line.source_location_id = item.location_id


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

    The plan takes the records of the product on every shelf of the zone in
    the product's removal order, as one list — every shelf but one that
    stands at a partner other than the one served, unless the zone stands
    there too (``core_api.locations.zone_shelves_async``); a line naming a
    record on such a shelf is refused as a dispatch from it would be. Each shelf it reaches becomes a
    share of the line: the line itself keeps the first, each other share is a
    sibling line, pinned to its shelf, whose item is the first record the
    plan drew there. Then every share is held on its shelf like any line that
    names one. A record the line names that stands outside the zone is refused
    as before. A line that names a batch is planned over that batch alone, and
    every share keeps it.

    The plan is read in the stock unit. A line written in another unit can
    still take from one shelf, but splitting it would mean converting each
    share back, which rounds; such a line is refused instead.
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
    if dt.is_scrap(doc.type):
        takes = await _write_off_takes_async(
            db,
            doc,
            line,
            item,
            template_id=template_id,
            location_id=None,
            quantity=needed,
            among_shelves=shelves,
        )
        expired_blocked = _expired_stock_is_left_out(takes)
        draws = []
        for take in takes:
            draws.extend(
                await core_api.stock.plan_draw_async(
                    db,
                    doc.organization_id,
                    template_id,
                    None,
                    take.quantity,
                    any_owner=True,
                    by_record=True,
                    lot_id=take.lot_id,
                    require_active_lot=take.require_active_lot,
                    batchless=take.batchless,
                    undated=take.undated,
                    among_shelves=shelves,
                )
            )
    else:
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

    A line pinned by a dispatch from a zone keeps its shelf only while the
    hold on it stands; a document that goes back to a draft or is cancelled
    gives the holds back, so the next confirmation plans the zone again. The
    split lines themselves stay.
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

    A receipt that loads an order's lines copies the order's unit prices
    digit for digit. Stamping it with the organization's currency would
    print those numbers under another sign, unconverted — the same defect
    the receipt-from-order path already answers by carrying the order's
    currency. That path passes it explicitly; a one-screen post has no
    caller to ask, so the answer comes from the order lines the payload
    already names. Mixed or absent currencies leave the organization's
    answer in place, which is what every other document gets.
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

    ``post_key`` names one press of a screen. The same press sent again — a
    double click, a retry after the answer was lost on the way back — must be
    answered with what the first one wrote, not write a second document. The
    lock makes the second wait for the first to commit instead of racing it,
    and holds until this transaction ends, so the caller writes the key on the
    document it makes before anyone else can look.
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
) -> Document:
    """Create a DRAFT document.

    ``post_key`` names the press, as on ``post_new_document``: a draft saved
    again under the key of a save whose answer was lost is answered with the
    draft the first save wrote, so the reader does not find two in Drafts.

    ``currency`` is for callers that build a document out of one already
    priced elsewhere — a receipt made from a purchase order, say. Passing it
    stops the header being stamped with the organization's currency while the
    lines carry the source's amounts unconverted. It is a keyword, not a
    request field: the currency of a document nobody derived it from is the
    organization's, and a client does not get to say otherwise.

    ``stock_already_applied`` is the same kind of keyword: it marks a document
    that only records a movement another module already made, so confirming and
    completing it leave the shelves alone.

    ``created_by_module`` names the module creating the document through
    ``warehouse_api``; the document keeps it, and only that module may later
    change its lines or cancel it through the module API.

    ``quantities_are_stored`` is for a copy of a document: its quantities were
    checked when they were typed and are not held to the unit's step again.
    """
    from . import document_types as dt
    from .document_type_config_service import get_type_config

    if post_key:
        made = await document_of_press(db, org_id, post_key)
        if made is not None:
            return made

    # The closure dialog says documents dated in the month cannot be
    # created or edited, so the guard checks the date before a document exists.
    # A document born into a closed month is unusable — it cannot be confirmed,
    # completed, updated or cancelled — so it is refused at the
    # door, where the message can still be acted on by changing the date.
    await check_period_not_closed_async(
        db,
        org_id,
        data.scheduled_date or await core_api.organizations.today_async(db, org_id),
    )

    # the organization's per-type configuration finally applies. It
    # fills the locations the operator would pick every time anyway, and it can
    # demand a partner on a type the Core rules leave optional.
    type_config = await get_type_config(db, org_id, dt.normalize(data.type))
    if type_config:
        data.source_location_id = (
            data.source_location_id or type_config.default_source_location_id
        )
        data.target_location_id = (
            data.target_location_id or type_config.default_target_location_id
        )

    # IN (Receipt) and OUT (Delivery) require a partner (supplier/customer) —
    # but only when the partners module is enabled. With the module off the
    # UI hides the partner field, so blocking here would deadlock the flow
    # . Mirrors the modules fallback: empty enabled_modules = all on.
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
    await validate_unit_prices_async(db, org_id, data.lines, data.type)

    # Before the document, not after: the profile defaults the header is
    # read from — the currency, the tax rule — belong to a profile that
    # exists before the first document of an organization is written, or
    # that first document answers differently from every one after it.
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
    # A draft is a plan, so it carries an identifier of its own rather than
    # a number of the register: numbers are given out when a draft is
    # confirmed (see confirm_document), where the counter row is claimed as
    # the last step before that write. Nothing here touches the counter, so
    # a plan written and thrown away costs the register nothing.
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

    Duplicating asks for no date, so one in a closed month gives way to today.
    A closed current month leaves no date to offer: the refusal then sends the
    reader to whoever may reopen it, never to a date to change.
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

    Copies type, partner, locations, scheduled_date (today when its month is
    closed), notes, external_reference, the currency the prices were written in, the reason a
    scrap or a return was written with, the fields modules keep in
    ``meta_data`` and all lines (expected_quantity, template,
    name/brand/barcode, uom, batch, serial, expiry, unit_price, tax_rate,
    ``meta_data``). A copy of a return is a return of the same document, and
    is refused when that has too little left to give back.
    A correction is not copied: it restates one document, and a second
    correction of it is written from that document.
    The new document always starts in DRAFT with an identifier of its own
    — even if the source is COMPLETED or CANCELLED — so it can be edited
    before confirmation, which is where its number is drawn. Done
    quantities are NOT copied.
    """
    source = await get_or_raise(db, org_id, source_doc_id)
    await db.refresh(source, attribute_names=['lines'])

    from . import document_types as dt
    from .schemas import DocumentCreate, DocumentLineCreate

    if dt.is_correction(source.type):
        raise ServiceRejectionError('document_correction_not_duplicable')

    # A receipt copies the product only: the record it lands on is decided
    # when the goods arrive. A document that takes goods off a shelf names the
    # record it takes, and confirming refuses a line that names none — so a
    # copy without it could not be confirmed until every line was picked
    # again. A receipt line that names no product keeps its record for the
    # same reason: the record is all it says of its goods, and confirming
    # refuses a receipt line that names neither. The record is kept while it
    # is still there; one deleted since is left out, and confirming names the
    # line that needs a new one.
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

    The form asks for it, and so do the create schemas of corrections and
    returns; a scrap posted by a script, a phone flow or another module is
    asked the same, or the month-end grouping by reason gets a row it cannot
    place. OTHER names no reason of its own, so there the note is the reason.
    """
    if reason_code is None or (
        reason_code == FREE_TEXT_REASON_CODE and not (notes or '').strip()
    ):
        raise ServiceRejectionError('document_scrap_reason_required')


def _write_scrap_reason(doc: Document, data: DocumentUpdate, sent: set[str]) -> None:
    """Write the reason a scrap draft was sent with; any other type refuses it.

    A scrap is asked what it will hold once the payload is in, so clearing
    the reason, or the note an OTHER stands on, is refused the way creating
    the scrap without them is.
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
    """Write the header fields the payload carried, and only those.

    Read where the payload's key set is still visible (AGENTS.md §2b): a
    named null clears, an absent key leaves the column alone, and a column
    this document may not leave empty is refused by name before anything is
    written.
    """
    from . import document_types as dt
    from .document_type_config_service import get_type_config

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
        # Clearing is a date change like any other. A document already
        # carrying a number is filed under the period it was numbered in,
        # so moving it re-files its number there — one document, one
        # period, which is what the date-based prefix exists to remove.
        # A draft still waiting for its number has nothing to move: its
        # date travels to confirmation, where the number is drawn from it.
        doc.scheduled_date = data.scheduled_date
        if not is_temporary_number(doc.number):
            from . import document_types as dt
            from .document_type_config_service import get_type_config

            type_config = await get_type_config(db, org_id, dt.normalize(doc.type))
            doc.number = await number_for_date_async(
                db,
                org_id,
                doc.type,
                doc.number,
                type_config.sequence_format if type_config else None,
                doc.scheduled_date,
            )
    if 'notes' in sent:
        doc.notes = data.notes
    if 'external_reference' in sent:
        doc.external_reference = data.external_reference
    if 'meta_data' in sent:
        doc.meta_data = data.meta_data or None


def _refuse_cleared(fields: list[str]) -> NoReturn:
    """Refuse a named null on a column this document may not leave empty.

    The same sentence, and the same exception, the putaway rule's refusal
    speaks (AGENTS.md §2b: modules share the message and the refusal set, not
    the helper) — a structured 400 naming the field, so the reader meets one
    shape wherever a field cannot be cleared.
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


# The pair this writer's journal keys come from: `update_document` logs the
# `fields` list cut from the update payload, so every key it can write is a
# field the schema and the model share. The snapshot-key exporter reads this
# declaration (backend/scripts/export_audit_snapshot_keys.py).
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

    ``if_match`` is the ETag of the copy the edit was made on
    (``app.core.edit_version``): naming a version the document has moved
    past is refused before anything else is judged. The document's UPDATE
    carries the version read here in its WHERE clause, so a save landing
    between this read and that write is refused by the write itself.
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
    # An edit changes the document whatever part of it it touched: lines
    # live in their own rows, so an edit of the lines alone would otherwise
    # leave the header — and its version, the one a second open form names —
    # where it was.
    doc.updated_at = datetime.now(UTC)

    # Presence decides, not truthiness (AGENTS.md §2b): a key the payload
    # carried is the client's instruction — a null clearing the column — and
    # a key it did not carry leaves the column alone. The blanket
    # ``is not None`` this replaces erased every clearing instruction, which
    # is why a cleared note or partner answered "updated" and changed
    # nothing.
    sent = data.model_fields_set

    if doc.type == 'CORRECTION':
        if 'notes' in sent:
            doc.notes = data.notes
        # Another module's fields are not the correction's business content,
        # so a module may still require one here.
        if 'meta_data' in sent:
            doc.meta_data = data.meta_data or None
        # Everything else is locked on a correction, and carrying the key is
        # the attempt: a null here is a clearing instruction on a column that
        # may not be cleared, so it is refused rather than dropped.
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
        links = return_links(doc.lines) if getattr(doc, 'return_of_id', None) else []
        are_stored = quantities_already_stored(doc.lines, data.lines)
        doc.lines.clear()
        await db.flush()
        profile = await get_or_create_profile(db, org_id)
        # The lines are priced in the document's own currency: the form shows
        # its prices in it, and a currency change since the draft was written
        # — the organization's or the profile's — converts nothing. Stamping
        # the header again would print the old numbers under the new code. A
        # document written without one falls back to the profile.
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

    The line's shelf is where its goods were put: re-aiming it from the
    document page, behind the open receiving dialog, re-planned a line the
    session had just closed, and the stock was later booked onto the new
    shelf while the goods stood on the old one.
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

    A receipt document only: dispatch and transfer lines speak of shelves
    goods LEAVE, and their documents already carry the destination. Open to
    DRAFT and CONFIRMED — the question comes up at the shelf, after the
    document was confirmed — and closed once the goods are booked. A named
    shelf has to be a real, still-listed one in this organization; the same
    function answers that for a rule's target and for the document's.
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
    # The line is a row of its own: the header is written too, so the
    # document's version moves and an edit form opened before this is
    # refused rather than saving over the shelf.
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


#: Where a module's fields may still change: before the goods are booked.
#: A confirmed document is still open — a pre-post check may be waiting for
#: the very field the reader is about to fill in.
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

    Only *module*'s key changes — another module's fields on the same record
    stay as they are — and empty *values* remove the key. The row is taken
    first, so two modules writing at once do not lose each other's key.
    Flushes; the caller commits.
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
    # A draft is a plan nobody confirmed: nothing was promised, no number
    # was given out, and throwing it away leaves the register whole. A
    # cancelled document is the opposite — it is an act that happened, with
    # a number the register handed out (or an identifier nothing consumed),
    # and deleting it erases the record of the act along with the paper.
    if doc.status != DocumentStatus.DRAFT.value:
        raise ServiceRejectionError('document_delete_status')
    # A rejected document sent back for rework is a draft that already
    # carries the number the register handed out. That number is evidence
    # of the act that gave it: deleting the draft would vanish it from the
    # list and the register, leaving only a hole. It is cancelled instead.
    if not is_temporary_number(doc.number):
        raise ServiceRejectionError('document_delete_numbered')
    # A member may discard the draft they typed themselves — an unfinished
    # receipt, issue or correction — but not a draft the application or a
    # module raised in their name: a backorder still holds goods owed, a
    # module's document belongs to the module, and a record of stock already
    # applied would erase the movement it records. Those, and anybody else's
    # draft, stay a manager's to remove.
    is_own_typed_draft = (
        doc.created_by == user_id
        and doc.backorder_id is None
        and doc.created_by_module is None
        and not doc.stock_already_applied
    )
    if not may_manage and not is_own_typed_draft:
        raise ForbiddenRejectionError('insufficient_permissions')

    # A module that holds documents drops what it keeps about this one: the
    # approvals module withdraws a request still open on it, so its queue
    # does not ask anybody to decide on a document that is gone. A draft is
    # never held, so this is defence in depth — a request raised on the same
    # action before a cancel cascade ran would otherwise linger.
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
