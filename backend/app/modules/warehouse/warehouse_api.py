"""The documents API other modules (e.g. purchase_orders) import directly."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from datetime import date
from decimal import Decimal
from typing import TYPE_CHECKING, Any, Literal, cast
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute, selectinload

from app.core.contracts import (
    CountDifferenceDTO,
    DocumentStateDTO,
    PreparedReceiptDTO,
    ReceiptLineFromPODTO,
    ReceiptToPrepareDTO,
    ReplenishmentProposalDTO,
)
from app.core.db_utils import in_ids
from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.core.module_scope import get_claimed_context_tags
from app.core.money import quantise
from app.core.public_api import core_api

from . import document_types as dt
from ._document_rework_service import rework_to_draft_after_reject
from ._document_workflow_crud import (
    get_or_raise,
    pin_lines_to_their_records_async,
    planned_date_meta,
    set_module_meta_data_async,
)
from ._document_workflow_helpers import _apply_line_tax_rates
from ._document_workflow_transitions import (
    confirm_after_approval,
    hold_document,
    release_after_approval_withdrawn,
)
from ._module_documents import (
    DocumentChangeRefusedError,
    cancel_document_async,
    change_document_lines_async,
    complete_document_async,
    correct_receipt_async,
)
from ._order_line_claims import committed_by_others_async, quantity_in_unit_async
from ._over_receipt import OverReceiptRefusedError, order_surplus_async
from ._po_receipt_guard import order_line_units_async
from ._replenishment_move import post_reserve_replenishment_async
from .approval_service import (
    document_sign_off,
    required_types,
    weighed_value_async,
)
from .document_correction_service import record_count_differences
from .document_filters import register_document_filter
from .document_numbering_service import (
    generate_number,
    highest_sequence,
    number_for_date_async,
)
from .document_profile_service import (
    get_or_create_profile,
    resolve_document_currency,
    resolve_partner_tax_id_required,
)
from .document_query_service import number_matches
from .document_return_service import create_return
from .document_type_config_service import get_type_config
from .document_value_service import (
    compute_line_gross,
    compute_line_tax,
)
from .document_workflow_service import confirm_document, create_document
from .home_shelf_service import REFUSED_QUARANTINE
from .line_remainder_owners import register_line_remainder_owner
from .line_shelf_life import shelf_life_meta
from .models import (
    Document,
    DocumentLine,
    DocumentPackage,
    DocumentStatus,
    PutawayCapacity,
)
from .packing_service import packing_slip_pdf_async
from .partner_settlement import records_on_places_async, settled_places_async
from .partner_settlement_bookers import (
    PostDispatch,
    PostedDocument,
    register_partner_settlement_booker,
    register_partner_settlement_terms,
)
from .pick_order_strategies import register_pick_order_strategy
from .pre_post_checks import register_pre_post_check
from .prepared_receipt_service import prepare_receipt_async, prepared_receipt_async
from .putaway_criteria import register_putaway_criterion
from .schemas import (
    DocumentCreate,
    DocumentLineCreate,
    DocumentLineStateDTO,
    DocumentTargetSummaryDTO,
    LineAmountsDTO,
)
from .work_item_providers import register_work_item_provider

if TYPE_CHECKING:
    from .document_filters import DocumentFilterProvider
    from .document_numbering_service import HighestInUse
    from .line_remainder_owners import LineClaim
    from .partner_settlement_bookers import SettlementBooker, SettlementTerms
    from .pick_order_strategies import PickOrderStrategy
    from .pre_post_checks import PrePostCheck, WithdrawalListener
    from .putaway_criteria import PutawayCriterion
    from .work_item_providers import WorkItemProvider

logger = get_logger(__name__)


class WarehouseAPI:
    """Create and query documents without importing the module's internals."""

    async def putaway_capacity_for_pair_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        *,
        location_id: UUID,
        product_template_id: UUID,
    ) -> Decimal | None:
        """The shelf's limit for this product, in the product's stock unit.

        None means no capacity is set: no limit, not zero.
        """

        max_quantity = await db.scalar(
            select(PutawayCapacity.max_quantity).where(
                PutawayCapacity.organization_id == org_id,
                PutawayCapacity.location_id == location_id,
                PutawayCapacity.product_template_id == product_template_id,
            )
        )
        return max_quantity

    async def putaway_capacity_map_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        *,
        pairs: Iterable[tuple[UUID, UUID]],
    ) -> dict[tuple[UUID, UUID], Decimal]:
        """The limits of many (location, product) pairs in one read.

        A pair with no entry is absent from the map: no limit, not zero.
        """

        wanted = set(pairs)
        if not wanted:
            return {}
        rows = await db.execute(
            select(
                PutawayCapacity.location_id,
                PutawayCapacity.product_template_id,
                PutawayCapacity.max_quantity,
            ).where(
                PutawayCapacity.organization_id == org_id,
                PutawayCapacity.location_id.in_({loc for loc, _ in wanted}),
                PutawayCapacity.product_template_id.in_({tpl for _, tpl in wanted}),
            )
        )
        return {
            (location_id, template_id): max_quantity
            for location_id, template_id, max_quantity in rows
            if (location_id, template_id) in wanted
        }

    async def generate_number_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        doc_type: str,
        *,
        document_date: date | None = None,
        highest_in_use: HighestInUse | None = None,
        sequence_format: str | None = None,
        sequence_width: int | None = None,
    ) -> str:
        """The next number of *doc_type* in this organization's register.

        One engine numbers everything, so the organization's format reaches every
        type. A type whose records live outside the ``documents`` table passes
        ``highest_in_use``, or the engine starts its counter at one and hands out
        a number somebody already has.

        ``sequence_format`` is the ``DocumentTypeConfig`` override, loaded by the
        caller. ``sequence_width`` keeps the digit width of a type whose printed
        numbers already have their own.
        """

        return await generate_number(
            db,
            org_id,
            doc_type,
            sequence_format,
            document_date=document_date,
            highest_in_use=highest_in_use,
            sequence_width=sequence_width,
        )

    async def renumber_for_date_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        doc_type: str,
        number: str,
        document_date: date | None,
        *,
        highest_in_use: HighestInUse | None = None,
    ) -> str:
        """*number* while it still matches *document_date*'s period, else a new one."""

        return await number_for_date_async(
            db,
            org_id,
            doc_type,
            number,
            None,
            document_date,
            highest_in_use,
        )

    @staticmethod
    def highest_sequence(numbers: Iterable[str], prefix: str) -> int:
        """The highest number already used among *numbers* for *prefix*.

        Seeds the register of records that live outside the ``documents`` table.
        """

        return highest_sequence(numbers, prefix)

    async def create_and_confirm_document_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        data: Any,
        user_id: UUID,
        *,
        currency: str | None = None,
        module: str | None = None,
        hold_on_records_shelf: bool = False,
    ) -> Document:
        """Create and confirm a document from a ``DocumentCreate``.

        Pass ``currency`` when the document is derived from something already
        priced: the amounts are not converted, so their currency travels too.

        Pass ``module``, your module's name, to own the document: only your module
        may then change its lines (``change_document_lines_async``), cancel it
        (``cancel_document_async``), complete it (``complete_document_async``) or
        correct what it received (``correct_receipt_async``). Without it a person
        changes it on the screens.

        Merge ``planned_date_meta`` into ``meta_data`` when ``scheduled_date`` is
        only the day you plan the goods to move.

        Pass ``hold_on_records_shelf`` when you planned each line's record
        yourself: under a source with places below it, the line is then held on
        its record's shelf instead of being planned over those places again.
        """

        doc = await create_document(
            db, org_id, data, user_id, currency=currency, created_by_module=module
        )
        if hold_on_records_shelf:
            await pin_lines_to_their_records_async(db, doc)
        doc = await confirm_document(db, org_id, doc.id, user_id)
        return cast('Document', doc)

    async def change_document_lines_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        document_id: UUID,
        module: str,
        user_id: UUID,
        *,
        quantities: Mapping[UUID, Decimal] | None = None,
        remove: Iterable[UUID] = (),
        add: Sequence[DocumentLineCreate] = (),
    ) -> Document:
        """Change the lines of a confirmed document your module created.

        ``quantities`` sets ``{line_id: quantity}``, in each line's own unit and
        above zero; ``remove`` takes lines off and ``add`` appends them. Lowering
        a line releases the difference of its hold, raising it holds the extra on
        the shelf the line takes from, and an added line is held as confirmation
        holds one. A line with goods picked can be neither changed nor removed.

        Refused with ``DocumentChangeRefusedError``, nothing changed: a document
        a person or another module created, one not confirmed (draft, waiting for
        approval, completed, cancelled), one with an open scanning session or
        packages, a picked line, a closed inventory month, and an extra the shelf
        cannot cover (the error names the record). The message is a sentence for
        your screen in the reader's language, ``reason`` the word to branch on,
        ``line_id`` the line it is about. Runs in a savepoint of your transaction,
        so you may catch the refusal and go on.

        The confirmation's pre-post checks run again on the changed document, in
        the same savepoint: a module that holds it parks it in PENDING_APPROVAL,
        and a check that refuses refuses the change. The document's journal
        records your module and ``user_id``. Flushes; the caller commits.
        """

        return await change_document_lines_async(
            db,
            org_id,
            document_id,
            module,
            user_id,
            quantities=quantities or {},
            remove=remove,
            add=add,
        )

    async def create_customer_return_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        document_id: UUID,
        quantities: Mapping[UUID, Decimal],
        user_id: UUID,
        *,
        reason_code: str,
        notes: str | None = None,
    ) -> Document:
        """Record that a customer sends goods of a completed dispatch back.

        ``quantities`` is ``{line_id: quantity}``: the dispatch's lines, each in
        its own unit. The return is confirmed, so it waits in the warehouse's
        work and no stock moves until it is completed (``document.completed``);
        ``document.returned`` announces it at once. ``reason_code`` is one of the
        return reasons, and ``OTHER`` needs ``notes``. Refused as on the return
        screen: not a completed dispatch, or more than is left to give back.
        Flushes; the caller commits.
        """

        original = await get_or_raise(db, org_id, document_id)
        if not dt.is_dispatch(original.type):
            raise ServiceRejectionError('document_return_type_not_eligible')
        numbers = {line.id: line.line_number for line in original.lines}
        if any(line_id not in numbers for line_id in quantities):
            raise ServiceRejectionError('document_line_not_found')
        returned = await create_return(
            db,
            document_id,
            [
                {
                    'original_line_number': numbers[line_id],
                    'return_quantity': quantity,
                }
                for line_id, quantity in quantities.items()
            ],
            org_id,
            user_id,
            notes=notes,
            reason_code=reason_code,
        )
        return cast(
            'Document', await confirm_document(db, org_id, returned.id, user_id)
        )

    async def cancel_document_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        document_id: UUID,
        module: str,
        user_id: UUID,
    ) -> Document:
        """Cancel a document your module created that is not completed.

        Releases its holds and announces ``document.cancelled``. Refused with
        ``DocumentChangeRefusedError``, nothing changed: a document a person or
        another module created, a completed or cancelled one, one with an open
        scanning session, packages or picked goods, and one in a closed inventory
        month. The document's journal records your module and ``user_id``. Runs
        in a savepoint; the caller commits.
        """

        return await cancel_document_async(db, org_id, document_id, module, user_id)

    async def complete_document_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        document_id: UUID,
        module: str,
        user_id: UUID,
    ) -> Document:
        """Complete a confirmed document your module created, as it was planned.

        A dispatch ships the quantity each line held at confirmation, a receipt
        books the quantity each line expects, through the same stock posting as
        completing it in the warehouse. A document dated after today, or
        on a planned date (``planned_date_meta``), is dated today, and takes a new
        number if that moves it to another numbering period. Refused with
        ``DocumentChangeRefusedError``, nothing changed: a document your module
        did not create, one not confirmed (draft, waiting for approval, completed,
        cancelled), one with an open scanning session or packages, and one in a
        closed month. A pre-post check that refuses raises its own
        ``InterceptorError``. Runs in a savepoint; the caller commits.
        """

        return await complete_document_async(db, org_id, document_id, module, user_id)

    async def correct_receipt_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        document_id: UUID,
        module: str,
        user_id: UUID,
        *,
        deltas: Mapping[UUID, Decimal],
    ) -> Document:
        """Correct a completed receipt your module created.

        ``deltas`` is ``{line_id: change}`` in each line's own unit: ``-3`` takes
        three off what the line received. Lines left out, and a change of zero,
        stay as they are. Posts a correction dated today and returns it; the
        receipt keeps its quantities. A correction an approval holds comes back in
        PENDING_APPROVAL and moves the stock once it is granted; until then your
        module may cancel it (``cancel_document_async``).

        Refused with ``DocumentChangeRefusedError``, nothing changed: a receipt a
        person or another module created (``not_yours``), one not completed
        (``status``), a line it does not have (``unknown_line``), and, as
        ``invalid``, a document that is not a receipt, more than is left of the
        line or in stock, a surplus past the over-receipt tolerance (receive the
        extra on a new receipt), a closed current month, and a pre-post check that
        refuses. Two corrections of one receipt wait for each other. Runs in a
        savepoint; the caller commits.
        """

        return await correct_receipt_async(
            db, org_id, document_id, module, user_id, deltas=deltas
        )

    @staticmethod
    def planned_date_meta(day: date | None) -> dict[str, dict[str, object]]:
        """``meta_data`` for a document whose ``scheduled_date`` is only a plan.

        Give the same *day* as ``scheduled_date``, ``None`` for no date. Completion
        then dates the document the day the goods move, earlier or later, unless a
        person has chosen another date. Merge it with your own module's key.
        """

        return planned_date_meta(day)

    @staticmethod
    def shelf_life_meta(days: int) -> dict[str, dict[str, object]]:
        """``meta_data`` for a dispatch line whose goods must have *days* left.

        When the dispatch completes it takes only records that last that long from
        that day, and none without an expiry date. Merge it with your own module's
        key.
        """

        return shelf_life_meta(days)

    @staticmethod
    def register_line_remainder_owner(module: str, claims: LineClaim) -> None:
        """Keep the unshipped rest of your lines on your order, not on a backorder.

        Call at your module's import time. When a document completes short, a
        line ``claims`` (given a ``DocumentLineToPostDTO``) answers True for gets
        no backorder: your module still owes its rest. The claim holds even where
        your module is switched off for the organization, and must not touch the
        database. Purchase orders claim the lines naming ``source_po_line_id``.
        """

        register_line_remainder_owner(module, claims)

    @staticmethod
    def register_partner_settlement_booker(
        module: str, booker: SettlementBooker
    ) -> None:
        """Book settlements with partners as your own records, around their dispatch.

        Call at your module's import time. While your module is enabled for the
        organization, every settlement (the warehouse's screen and yours) calls
        ``booker(db, org_id, user_id, dispatch, post)``: *dispatch* is the
        ``DocumentCreate`` the warehouse would post, and
        ``await post(dispatch, your_module)`` posts it, with your lines' prices
        and ``meta_data`` if you replace them. ``exchange_rate=`` carries a rate
        the person typed for the customer's currency; without it, take the last
        rate used for that currency. Return the document ``post`` gave; the
        caller commits both.
        """

        register_partner_settlement_booker(module, booker)

    @staticmethod
    def register_partner_settlement_terms(module: str, terms: SettlementTerms) -> None:
        """Name the currency a settlement is written in and the last rate used for it.

        Call at your module's import time. While your module is enabled for the
        organization, the settlement preview asks
        ``terms(db, org_id, partner_id)`` for ``(currency, exchange_rate)``: the
        currency of the settlement's order and the latest rate used for it
        (``None`` until one is given). With no reader, or a ``None`` answer for
        the currency, the warehouse's document currency stands.
        """

        register_partner_settlement_terms(module, terms)

    async def records_at_partner_place_async(
        self, db: AsyncSession, org_id: UUID, partner_id: UUID, location_id: UUID
    ) -> dict[UUID, Decimal]:
        """What a partner's place holds, per product, as a settlement counts it.

        Covers the place and those below it at the same partner, without batches
        that may not leave. Refused when the place is not at the partner.
        """

        places = await settled_places_async(db, org_id, partner_id, location_id)
        return await records_on_places_async(db, org_id, places)

    async def prepare_receipt_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        data: ReceiptToPrepareDTO,
        user_id: UUID,
    ) -> PreparedReceiptDTO:
        """Write a supplier's document down as one receipt a person checks.

        Moves no stock. A line not naming its product by id, barcode or SKU stays
        without one, and the answer offers the closest products. An assistant's
        receipt with every line settled is submitted for approval where approvals
        hold documents; any other receipt stays a draft. Preparing the same
        supplier's document twice returns the first receipt. The caller commits.
        """

        return await prepare_receipt_async(db, org_id, data, user_id)

    async def get_prepared_receipt_async(
        self, db: AsyncSession, org_id: UUID, document_id: UUID
    ) -> PreparedReceiptDTO | None:
        """What a person decided about a receipt, and why when they refused it.

        ``None`` for an id that names no receipt of the organization.
        """

        return await prepared_receipt_async(db, org_id, document_id)

    async def create_document_draft_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        data: DocumentCreate,
        user_id: UUID,
    ) -> Document:
        """Create a DRAFT document for stock the caller already moved itself.

        For callers (e.g. recipe picking) that only need it in the register. It is
        marked as applied already: confirming holds nothing and completing it
        moves nothing, so the goods cannot come off the shelf a second time.
        """

        doc = await create_document(
            db, org_id, data, user_id, stock_already_applied=True
        )
        return cast('Document', doc)

    async def record_count_differences_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        user_id: UUID,
        *,
        location_id: UUID,
        differences: list[CountDifferenceDTO],
        reference: str,
        notes: str | None = None,
    ) -> tuple[UUID, str] | None:
        """Write the one completed adjustment that records a count's differences.

        The count has already moved the stock, so the document moves nothing (see
        ``record_count_differences``). Commits nothing. Returns the document's id
        and number, or ``None`` when there is no difference or the warehouse
        module is off for the organization.
        """

        if not differences:
            return None
        if not await core_api.organizations.is_module_enabled_async(
            db, org_id, 'warehouse'
        ):
            return None

        doc = await record_count_differences(
            db,
            org_id,
            user_id,
            location_id=location_id,
            differences=differences,
            reference=reference,
            notes=notes,
        )
        return doc.id, doc.number

    def _build_receipt_from_po_data(
        self,
        partner_id: UUID | None,
        target_location_id: UUID,
        po_number: str,
        scheduled_date: date | None = None,
        notes: str | None = None,
        lines: list[ReceiptLineFromPODTO] | None = None,
    ) -> DocumentCreate:
        doc_lines = [
            DocumentLineCreate.carrying(
                product_template_id=line.product_template_id,
                name=line.name,
                expected_quantity=line.quantity,
                unit_price=line.unit_price,
                uom_id=line.uom_id,
                tax_rate=line.tax_rate,
                notes=line.notes,
                source_po_line_id=line.source_po_line_id,
            )
            for line in (lines or [])
        ]

        return DocumentCreate(
            type='IN',
            partner_id=partner_id,
            target_location_id=target_location_id,
            scheduled_date=scheduled_date,
            notes=notes,
            external_reference=po_number,
            lines=doc_lines,
        )

    async def create_receipt_from_po_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        user_id: UUID,
        partner_id: UUID | None,
        target_location_id: UUID,
        po_number: str,
        scheduled_date: date | None = None,
        notes: str | None = None,
        lines: list[ReceiptLineFromPODTO] | None = None,
        currency: str | None = None,
    ) -> Document:
        """Create and confirm an IN receipt document.

        Pass ``currency``, the order's: the line prices are copied off it, and
        would otherwise be read in the organization's currency.
        """
        doc_data = self._build_receipt_from_po_data(
            partner_id,
            target_location_id,
            po_number,
            scheduled_date=scheduled_date,
            notes=notes,
            lines=lines,
        )

        return await self.create_and_confirm_document_async(
            db, org_id, doc_data, user_id, currency=currency, module='purchase_orders'
        )

    async def list_by_source_po_line_ids_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        po_line_ids: list[UUID],
    ) -> list[Any]:
        """The documents linked to the given PO line IDs, newest first."""

        if not po_line_ids:
            return []

        result = await db.execute(
            select(DocumentLine.document_id)
            .where(DocumentLine.source_po_line_id.in_(po_line_ids))
            .distinct()
        )
        receipt_ids_raw = result.scalars().all()
        receipt_ids = list(receipt_ids_raw)
        if not receipt_ids:
            return []

        result2 = await db.execute(
            select(Document)
            .where(
                Document.id.in_(receipt_ids),
                Document.organization_id == org_id,
            )
            .order_by(Document.created_at.desc())
        )
        return list(result2.scalars().all())

    async def post_reserve_replenishment_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        user_id: UUID,
        proposal: ReplenishmentProposalDTO,
        *,
        scanned_code: str | None = None,
    ) -> DocumentStateDTO:
        """Carry out the reserve move a reorder rule's alert proposes.

        The caller derives *proposal* from live stock. The warehouse checks the
        shelf scan its profile asks for, then creates and posts one internal
        transfer under the usual period, approval and stock rules. An empty
        proposal (the shortage is gone) is refused.
        """

        doc = await post_reserve_replenishment_async(
            db, org_id, user_id, proposal, scanned_code=scanned_code
        )
        return DocumentStateDTO(
            id=doc.id,
            number=doc.number,
            type=doc.type,
            status=doc.status,
            confirmed_by=doc.confirmed_by,
            held_by=doc.held_by,
        )

    async def committed_to_order_lines_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        order_line_ids: list[UUID],
        *,
        excluding_document_id: UUID | None = None,
    ) -> dict[UUID, Decimal]:
        """``{order_line_id: quantity documents have already spoken for}``.

        In the product's stock unit, to weigh against a module's own ceiling. A
        completed receipt counts what it brought, an open one what it expects, a
        cancelled one nothing; *excluding_document_id* is left out.
        """

        return await committed_by_others_async(
            db, org_id, excluding_document_id, order_line_ids
        )

    async def order_surplus_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        *,
        quantity: Decimal,
        remaining: Decimal,
        may_exceed: bool,
        product: str | None,
        order_label: tuple[str, int] | None,
        order_line_id: UUID,
        excluding_document_id: UUID | None,
        product_template_id: UUID | None = None,
        uom_id: UUID | None = None,
    ) -> OverReceiptRefusedError | None:
        """Whether *quantity*, past *remaining* on an order line, may stand.

        The over-receipt rule for the module owning the order: the organization's
        tolerance and hard ceiling, and ``warehouse:receive_over_tolerance``
        (*may_exceed*). ``None`` when it may; otherwise the
        ``OverReceiptRefusedError`` to raise, which carries the sentence, the
        ``question`` a holder is asked and the ``holders`` of the order line's
        rest. Past the ceiling it refuses everyone.
        """
        return await order_surplus_async(
            db,
            org_id,
            quantity=quantity,
            remaining=remaining,
            may_exceed=may_exceed,
            product=product,
            order_label=order_label,
            order_line_id=order_line_id,
            excluding_document_id=excluding_document_id,
            product_template_id=product_template_id,
            uom_id=uom_id,
        )

    @staticmethod
    def register_work_item_provider(module: str, provider: WorkItemProvider) -> None:
        """Add your own tasks to To do and the work board.

        Call at your module's import time. The provider takes
        ``(db, org_id, query)`` (``query`` names the day, page size and reader)
        and returns ``(tasks, total)`` as ``WorkItemDTO``s: a kind, the sentence
        or a built-in sentence's fields, the due day, ``todo``, ``in_progress``
        or ``done`` (only when ``query.done_since`` asks for finished work) read
        from your own records, and one next action as a label and an in-app link.
        It is called only while ``module`` is enabled for the organization; an
        error in it is logged and leaves the rest of the list.
        """

        register_work_item_provider(module, provider)

    @staticmethod
    def register_pre_post_check(
        module: str,
        check: PrePostCheck,
        on_withdrawn: WithdrawalListener | None = None,
    ) -> None:
        """Let your module stop a document from posting, or hold it.

        Call at your module's import time. The check takes
        ``(db, org_id, document)``, a ``DocumentToPostDTO`` with its lines and
        submitter, and is asked inside the posting's transaction twice:
        ``stage='confirm'`` once a draft has its number and before stock is
        reserved, and ``stage='post'`` before stock moves, when each line's
        ``done_quantity`` is what is being posted. Every door goes through both:
        one-step post, confirm, complete, and a release that completes.

        Return ``None`` to let it go on. Raise ``InterceptorError`` with a message
        in the reader's language (``get_module_error_message``) to refuse: a 422
        with that message and your ``error_code``, and the transaction is rolled
        back. Any other exception refuses too, as an error. Asked only while
        ``module`` is enabled for the organization. It must not commit.

        Returning ``'hold'`` at ``confirm`` confirms the document and parks it in
        ``PENDING_APPROVAL`` for your module: numbered, stock reserved, and
        nothing completes it until you call ``release_document_async``,
        ``withdraw_hold_async`` or ``return_to_draft_async``. The hold of a
        module switched off for the organization stands down. The approvals
        module gates documents this way.

        ``on_withdrawn`` ``(db, org_id, document_id, user_id)`` is told, in the
        same transaction, when a document is cancelled or deleted, so you can
        drop what you keep about it. It must not commit, and an exception it
        raises refuses the withdrawal.
        """

        register_pre_post_check(module, check, on_withdrawn)

    @staticmethod
    def register_putaway_criterion(module: str, criterion: PutawayCriterion) -> None:
        """Let your module turn down shelves the putaway ranking would offer.

        Call at your module's import time. When an operator's putaway rule takes
        a receipt line, the criterion takes ``(db, org_id, candidate)``, a
        ``PutawayCandidateDTO`` with the line's product, category and quantity in
        the stock unit and the rule's shelves in walking order, and returns the
        shelves that may not take it (empty lets all through). The ranking walks
        the rest by capacity. When you turn down every shelf, the rule steps
        aside: the line goes to the document's destination and the plan says
        ``planned_rule_warning='refused'``.

        It is asked both for the preview a reader sees and in the booking, inside
        their transaction, and must not write. A shelf the worker named on the
        line and a serial number's own record are not asked about: stop those
        with a pre-post check. Asked only while ``module`` is enabled for the
        organization; an exception it raises fails the read or posting that
        asked.
        """

        register_putaway_criterion(module, criterion)

    async def get_document_state_async(
        self, db: AsyncSession, org_id: UUID, document_id: UUID
    ) -> DocumentStateDTO | None:
        """Where a document of this organization stands, or ``None``."""

        states = await self.get_document_states_async(db, org_id, [document_id])
        return states.get(document_id)

    async def get_document_states_async(
        self, db: AsyncSession, org_id: UUID, document_ids: Sequence[UUID]
    ) -> dict[UUID, DocumentStateDTO]:
        """Where each of these documents stands, in one read.

        An id that names no document of the organization is left out.
        """

        if not document_ids:
            return {}
        rows = await db.execute(
            select(
                Document.id,
                Document.number,
                Document.type,
                Document.status,
                Document.confirmed_by,
                Document.held_by,
                Document.requested_by,
            ).where(
                Document.organization_id == org_id, in_ids(Document.id, document_ids)
            )
        )
        return {
            row.id: DocumentStateDTO(
                id=row.id,
                number=row.number,
                type=row.type,
                status=row.status,
                confirmed_by=row.confirmed_by,
                held_by=row.held_by,
                requested_by=row.requested_by,
            )
            for row in rows.all()
        }

    async def packed_shipments_async(
        self, db: AsyncSession, org_id: UUID, document_ids: Sequence[UUID]
    ) -> dict[UUID, str]:
        """The numbers of those of these documents that were completed in packages."""

        if not document_ids:
            return {}
        rows = await db.execute(
            select(Document.id, Document.number).where(
                Document.organization_id == org_id,
                in_ids(Document.id, document_ids),
                Document.status == DocumentStatus.COMPLETED.value,
                Document.id.in_(
                    select(DocumentPackage.document_id).where(
                        DocumentPackage.organization_id == org_id
                    )
                ),
            )
        )
        return dict(rows.tuples().all())

    async def packing_slip_pdf_async(
        self, db: AsyncSession, org_id: UUID, document_id: UUID, lang: str
    ) -> bytes:
        """The packing slip of every package of a dispatch, one sheet each."""

        _, pdf = await packing_slip_pdf_async(db, org_id, document_id, None, lang)
        return pdf

    async def document_sign_off_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        document_id: UUID,
        *,
        as_status: str | None = None,
    ) -> Literal['required', 'not_required', 'unspecified']:
        """What the document profile says about signing this document off.

        ``required`` — a listed type, or a value over the threshold (or no
        value at all under one); ``not_required`` — the profile names what
        needs signing off and this is not it, or the document is not being
        confirmed or executed; ``unspecified`` — the profile names nothing,
        which leaves the decision to whoever gates documents. ``as_status``
        weighs the document at another status than its own: a draft about
        to be confirmed is asked about as ``CONFIRMED``.
        """

        doc = await get_or_raise(db, org_id, document_id)
        profile = await get_or_create_profile(db, org_id)
        # Read only when there is a limit to compare with.
        threshold_currency = (
            await resolve_document_currency(db, org_id, profile)
            if profile.approval_threshold is not None
            else None
        )
        return document_sign_off(
            doc,
            profile,
            value=await weighed_value_async(db, doc),
            status=as_status,
            threshold_currency=threshold_currency,
        )

    async def document_value_unknown_async(
        self, db: AsyncSession, org_id: UUID, document_id: UUID
    ) -> bool:
        """Whether a value limit is set and this document has no value to weigh.

        A document of a type that always needs sign-off answers ``False``:
        a price would not spare it.
        """

        doc = await get_or_raise(db, org_id, document_id)
        profile = await get_or_create_profile(db, org_id)
        if profile.approval_threshold is None or doc.type in required_types(profile):
            return False
        return await weighed_value_async(db, doc) is None

    async def documents_sign_off_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        document_ids: Sequence[UUID],
        *,
        as_status: str | None = None,
    ) -> dict[UUID, Literal['required', 'not_required', 'unspecified']]:
        """``document_sign_off_async`` for many documents.

        One read for the documents with their lines and one for the profile. An
        id that names no document of the organization is left out.
        """

        if not document_ids:
            return {}
        documents = (
            await db.scalars(
                select(Document)
                .options(selectinload(Document.lines))
                .where(
                    Document.organization_id == org_id,
                    Document.id.in_(document_ids),
                )
            )
        ).all()
        profile = await get_or_create_profile(db, org_id)
        threshold_currency = (
            await resolve_document_currency(db, org_id, profile)
            if profile.approval_threshold is not None
            else None
        )
        return {
            doc.id: document_sign_off(
                doc,
                profile,
                value=await weighed_value_async(db, doc),
                status=as_status,
                threshold_currency=threshold_currency,
            )
            for doc in documents
        }

    @staticmethod
    def line_amounts(
        quantity: Decimal, unit_price: Decimal | None, tax_rate: Decimal | None
    ) -> LineAmountsDTO:
        """A line's net, tax and gross by the rule a document line follows.

        Net is quantity times unit price rounded to money, tax the rate on that
        rounded net rounded again, gross their sum, so an order and the document
        it ships on agree to the cent. No price means no amounts (``None``, not
        zero); no rate means no tax, and gross is net.
        """

        if unit_price is None:
            return LineAmountsDTO()
        net = quantise(quantity * unit_price)
        tax = compute_line_tax(net, tax_rate)
        return LineAmountsDTO(net=net, tax=tax, gross=compute_line_gross(net, tax))

    async def list_document_lines_async(
        self, db: AsyncSession, org_id: UUID, document_ids: Sequence[UUID]
    ) -> list[DocumentLineStateDTO]:
        """The lines of these documents with their documents' status.

        Read-only; a document not found in the organization is absent. Ordered by
        document, then line number.
        """

        if not document_ids:
            return []
        # Columns only: loading the line entity reads its product, unit and places.
        rows = await db.execute(
            select(
                Document.id.label('document_id'),
                Document.type.label('document_type'),
                Document.status.label('document_status'),
                Document.completed_at,
                DocumentLine.id,
                DocumentLine.line_number,
                DocumentLine.item_id,
                DocumentLine.product_template_id,
                DocumentLine.expected_quantity,
                DocumentLine.done_quantity,
                DocumentLine.corrects_line_id,
                DocumentLine.meta_data,
            )
            .join(DocumentLine, DocumentLine.document_id == Document.id)
            .where(
                Document.organization_id == org_id, in_ids(Document.id, document_ids)
            )
            .order_by(Document.id, DocumentLine.line_number)
        )
        return [
            DocumentLineStateDTO(
                document_id=row.document_id,
                document_status=str(row.document_status),
                document_completed_at=row.completed_at,
                id=row.id,
                line_number=row.line_number,
                item_id=row.item_id,
                product_template_id=row.product_template_id,
                expected_quantity=row.expected_quantity,
                done_quantity=row.done_quantity,
                returns_line_id=row.corrects_line_id
                if dt.is_receipt(row.document_type)
                else None,
                meta_data=dict(row.meta_data or {}),
            )
            for row in rows.all()
        ]

    async def partner_lacks_required_tax_id_async(
        self, db: AsyncSession, org_id: UUID, partner_id: UUID
    ) -> str | None:
        """The partner's name when an invoice needs a tax id the partner lacks.

        The document profile (else the country's rule) decides whether one is
        demanded; a private person is never asked. Unlike a warehouse document,
        which only warns on the country default, the invoice hand-off enforces
        it. ``None`` when not demanded or the partner has one.
        """

        profile = await get_or_create_profile(db, org_id)
        if not await resolve_partner_tax_id_required(db, org_id, profile):
            return None
        partner = await core_api.partners.get_async(db, org_id, partner_id)
        if partner is not None and not partner.tax_id and not partner.is_consumer:
            return str(partner.name)
        return None

    async def default_dispatch_location_async(
        self, db: AsyncSession, org_id: UUID
    ) -> UUID | None:
        """The place a dispatch takes its goods from when nothing names one.

        The dispatch type's default source unless it is in quarantine, else the one
        place the organization can dispatch from; ``None`` when there are several or
        none.
        """

        config = await get_type_config(db, org_id, dt.OUT)
        default = config.default_source_location_id if config else None
        held_back = await core_api.locations.held_back_async(db, org_id)
        if default is not None and held_back.get(default) != REFUSED_QUARANTINE:
            return default
        places = await core_api.locations.list_async(
            db, org_id, usage='internal', limit=200
        )
        claimed = get_claimed_context_tags()
        offered = [
            place
            for place in places
            if place.id not in held_back
            and (place.context_tag is None or place.context_tag not in claimed)
        ]
        if len(places) >= 200 or len(offered) != 1:
            return None
        return offered[0].id

    async def fill_line_tax_rates_async(
        self, db: AsyncSession, org_id: UUID, lines: Iterable[Any]
    ) -> None:
        """Put the rate a document line would take on lines that name none.

        For a module pricing its own lines (e.g. order lines): the product's or
        category's rate, else the document default under the profile's tax
        handling. *lines* carry ``product_template_id`` and ``tax_rate``; a rate
        already on a line stays.
        """

        profile = await get_or_create_profile(db, org_id)
        await _apply_line_tax_rates(db, org_id, profile, list(lines))

    async def hold_document_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        document_id: UUID,
        module: str,
        *,
        user_id: UUID | None = None,
    ) -> bool:
        """Park a confirmed document for ``module`` outside a confirmation.

        For a sign-off requested by hand on a document no rule demanded it for.
        Returns whether it now waits for the module; a document in another state,
        or waiting for another module, is left as is. Flushes; the caller commits.
        """

        return await hold_document(db, org_id, document_id, module, user_id=user_id)

    async def release_document_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        document_id: UUID,
        module: str,
        *,
        user_id: UUID | None = None,
    ) -> None:
        """Let a document ``module`` holds go on, as confirmed.

        Announced as the confirmation. A document submitted through the one-step
        action is also posted, in the caller's transaction; a refused posting
        raises, and the caller is expected to refuse what released it.
        ``user_id`` is who let it go. A document ``module`` does not hold is left
        as is.
        """

        await confirm_after_approval(db, org_id, document_id, module, user_id=user_id)

    async def withdraw_hold_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        document_id: UUID,
        module: str,
        *,
        user_id: UUID | None = None,
    ) -> None:
        """Take back a hold with nothing decided: the document is confirmed again.

        Nothing is announced. A document an assistant submitted goes back to a
        draft, since no person confirmed it. One ``module`` does not hold is left
        as is.
        """

        await release_after_approval_withdrawn(
            db, org_id, document_id, module, user_id=user_id
        )

    async def return_to_draft_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        document_id: UUID,
        module: str,
        *,
        user_id: UUID | None = None,
        reason: str | None = None,
    ) -> None:
        """Refuse a document ``module`` holds: it goes back to a draft.

        Releases its reservation and clears its confirmation, so it can be
        corrected and submitted again; telling the submitter is your business. A
        confirmed document nothing holds can be sent back the same way. The
        journal carries ``user_id`` and ``reason``. The caller commits.
        """

        await rework_to_draft_after_reject(
            db, org_id, document_id, module, user_id=user_id, reason=reason
        )

    @staticmethod
    def register_pick_order_strategy(
        module: str, name: str, strategy: PickOrderStrategy
    ) -> None:
        """Let your module walk the warehouse its own way.

        Call at your module's import time. The strategy takes
        ``(db, org_id, lines)``, the session's lines as ``PickOrderLineDTO``
        (product, quantity, shelf and the shelf's path, the zone before the
        shelf), and returns those same lines in the picker's walking order.

        The organization chooses one in the warehouse settings, offered as
        ``<module>:pickOrderStrategies.<name>`` from your catalogue. The default
        ``location_sequence`` (the order locations are numbered) is registered the
        same way and applies when nothing is chosen or the chosen one's module is
        off for the organization. Asked once per session start, inside its
        transaction; it must not commit.
        """

        register_pick_order_strategy(module, name, strategy)

    @staticmethod
    def register_document_filter(
        module: str, name: str, provider: DocumentFilterProvider
    ) -> None:
        """Add a filter of your own to the documents list.

        Call at your module's import time. The list names it ``<module>:<name>``
        (``GET /warehouse/documents?module_filter=<module>:<name>``, sent by the
        frontend's ``documentFilterContributors``). When a reader turns it on,
        the provider takes ``(db, org_id)`` and returns a ``DocumentFilterDTO``:
        the ``meta_data`` fields of your module a line must carry for its
        document to stay listed. It may read your own tables and must not write.
        A filter of a module off for the organization is refused with a 400.
        """

        register_document_filter(module, name, provider)

    async def set_module_meta_data_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        doc_id: UUID,
        module: str,
        values: dict[str, Any],
        user_id: UUID,
        *,
        line_id: UUID | None = None,
    ) -> None:
        """Keep your module's own fields on a document, or on one of its lines.

        Stored as ``meta_data[module]``, replacing what the module kept; empty
        ``values`` remove the key, and other modules' keys stay. Pre-post checks
        read them in ``DocumentToPostDTO``, and a correction or return copies them
        from the document it restates. Refused once the document is completed or
        cancelled. Flushes; the caller commits.
        """

        await set_module_meta_data_async(
            db, org_id, doc_id, module, values, user_id, line_id=line_id
        )

    async def list_po_line_ids_with_confirmed_receipt_async(
        self, db: AsyncSession, org_id: UUID
    ) -> set[UUID]:
        """Order lines a confirmed receipt is already waiting to receive.

        Such a receipt (confirmed or waiting for approval) is the delivery's work
        already, so To do need not show the order too. A draft does not count.
        """

        rows = await db.scalars(
            select(DocumentLine.source_po_line_id)
            .join(Document, DocumentLine.document_id == Document.id)
            .where(
                DocumentLine.source_po_line_id.is_not(None),
                Document.status.in_(['CONFIRMED', 'PENDING_APPROVAL']),
                Document.organization_id == org_id,
            )
            .distinct()
        )
        return {line_id for line_id in rows if line_id is not None}

    async def get_pending_receipt_quantities_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        po_line_ids: list[UUID],
    ) -> dict[UUID, Decimal]:
        """``{po_line_id: pending_qty}`` of receipts neither completed nor cancelled.

        They take up order-line capacity through ``expected_quantity`` before
        ``quantity_received`` counts them, so the over-receipt guard adds them.
        Each quantity is in its order line's unit, that of ``quantity_ordered``
        and ``quantity_received``: 10 kg is 10000 on a line in grams.
        """

        if not po_line_ids:
            return {}

        result = await db.execute(
            select(
                DocumentLine.source_po_line_id,
                DocumentLine.expected_quantity,
                DocumentLine.product_template_id,
                DocumentLine.uom_id,
            )
            .join(Document, DocumentLine.document_id == Document.id)
            .where(
                DocumentLine.source_po_line_id.in_(po_line_ids),
                Document.status.notin_(['COMPLETED', 'CANCELLED']),
                Document.organization_id == org_id,
            )
        )
        rows = result.all()
        order_units = await order_line_units_async(db, org_id, po_line_ids)

        totals: dict[UUID, Decimal] = {}
        for po_line_id, expected_qty, template_id, uom_id in rows:
            quantity = await quantity_in_unit_async(
                db,
                org_id,
                template_id,
                expected_qty or Decimal('0'),
                uom_id,
                order_units.get(po_line_id),
            )
            totals[po_line_id] = totals.get(po_line_id, Decimal('0')) + quantity
        return totals

    async def in_flight_inbound_map_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        *,
        product_template_ids: Iterable[UUID],
    ) -> dict[tuple[UUID, UUID], Decimal]:
        """What transfers have promised into each shelf.

        A transfer reserves at confirmation (and may wait for approval) but moves
        stock only at completion, so until then the destination reads short; a
        caller deciding what to buy must count this or buy twice.

        The promise is the line's expected quantity, not reduced by
        ``done_quantity``: a picking scan writes that while the goods are still on
        the source shelf.

        Keyed by ``(location_id, product_template_id)`` in the product's stock
        unit, the grain ``list_quants_async`` answers in. Drafts are not counted.
        A line that names only a record takes its product from the record.
        """

        wanted = set(product_template_ids)
        if not wanted:
            return {}
        rows = await db.execute(
            select(
                Document.target_location_id,
                DocumentLine.product_template_id,
                DocumentLine.item_id,
                DocumentLine.uom_id,
                DocumentLine.expected_quantity,
            )
            .join(Document, DocumentLine.document_id == Document.id)
            .where(
                Document.organization_id == org_id,
                Document.type == dt.INT,
                Document.status.in_(
                    (
                        DocumentStatus.CONFIRMED.value,
                        DocumentStatus.PENDING_APPROVAL.value,
                    )
                ),
                Document.target_location_id.is_not(None),
                DocumentLine.product_template_id.in_(wanted)
                | DocumentLine.item_id.is_not(None),
            )
        )
        # Lines may be in their own unit and the shelf is counted in the product's
        # (see ``_reserve_quants_for_doc``): convert once per (product, unit).
        stated: dict[tuple[UUID, UUID, UUID | None], Decimal] = {}
        for location_id, template_id, item_id, uom_id, quantity in rows:
            if quantity is None or quantity <= 0:
                continue
            if template_id is None:
                item = (
                    await core_api.items.get_async(db, org_id, item_id)
                    if item_id is not None
                    else None
                )
                template_id = item.template_id if item is not None else None
            if template_id is None or template_id not in wanted:
                continue
            key = (location_id, template_id, uom_id)
            stated[key] = stated.get(key, Decimal('0')) + quantity
        inbound: dict[tuple[UUID, UUID], Decimal] = {}
        for (location_id, template_id, uom_id), quantity in stated.items():
            converted = await core_api.uoms.to_stock_uom_async(
                db, org_id, template_id, quantity, uom_id
            )
            pair = (location_id, template_id)
            inbound[pair] = inbound.get(pair, Decimal('0')) + converted
        return inbound

    async def get_active_received_quantities_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        po_line_ids: list[UUID],
    ) -> dict[UUID, Decimal]:
        """``{po_line_id: total_received}`` from COMPLETED receipts only.

        A CONFIRMED receipt is still pending. Each quantity is in its order line's
        unit, that of ``quantity_ordered`` and ``quantity_received``: 10 kg counts
        10000 on a line in grams.
        """

        return await self._received_on_order_lines_async(
            db, org_id, po_line_ids, DocumentLine.done_quantity
        )

    async def get_held_received_quantities_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        po_line_ids: list[UUID],
    ) -> dict[UUID, Decimal]:
        """``{po_line_id: held_on_arrival}`` from completed receipts only.

        What arrived but was held as damaged or on quality hold, in the order
        line's unit. It stays counted after the goods leave quarantine.
        """

        return await self._received_on_order_lines_async(
            db, org_id, po_line_ids, DocumentLine.held_quantity
        )

    async def _received_on_order_lines_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        po_line_ids: list[UUID],
        column: InstrumentedAttribute[Decimal],
    ) -> dict[UUID, Decimal]:
        """*column* of the completed receipt lines, summed per order line."""

        if not po_line_ids:
            return {}

        result = await db.execute(
            select(
                DocumentLine.source_po_line_id,
                column,
                DocumentLine.product_template_id,
                DocumentLine.uom_id,
            )
            .join(Document, DocumentLine.document_id == Document.id)
            .where(
                DocumentLine.source_po_line_id.in_(po_line_ids),
                Document.status == 'COMPLETED',
                Document.organization_id == org_id,
            )
        )
        rows = result.all()
        order_units = await order_line_units_async(db, org_id, po_line_ids)

        totals: dict[UUID, Decimal] = {}
        for po_line_id, stated, template_id, uom_id in rows:
            # Held goods are delivered goods: the order stops waiting for
            # them and the quarantine decides what happens to them.
            quantity = await quantity_in_unit_async(
                db,
                org_id,
                template_id,
                stated or Decimal('0'),
                uom_id,
                order_units.get(po_line_id),
            )
            totals[po_line_id] = totals.get(po_line_id, Decimal('0')) + quantity
        return totals

    async def search_document_ids_by_number_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        pattern: str,
    ) -> list[UUID]:
        """IDs of documents whose ``number`` matches *pattern*, ignoring case.

        The pattern must begin the number or follow a separator (see
        ``number_matches``). Lets the approvals queue search by target document
        number; not filtered by status.
        """

        result = await db.execute(
            select(Document.id).where(
                Document.organization_id == org_id,
                number_matches(pattern),
            )
        )
        return list(result.scalars().all())

    async def get_target_lines_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        target_id: UUID,
    ) -> list[dict[str, str | Decimal | None]]:
        """A document's lines for the approvals screen, empty for an unknown id."""

        lines = await db.scalars(
            select(DocumentLine)
            .join(Document, Document.id == DocumentLine.document_id)
            .where(Document.id == target_id, Document.organization_id == org_id)
            .order_by(DocumentLine.line_number, DocumentLine.id)
        )
        return [
            {
                'name': line.name
                or (line.product_template and line.product_template.name)
                or '',
                'quantity': line.expected_quantity,
                'uom_symbol': line.uom.symbol if line.uom else None,
                'unit_price': line.unit_price,
            }
            for line in lines
        ]

    async def get_target_summaries_by_ids_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        target_ids: list[UUID],
    ) -> dict[UUID, Any]:
        """``{doc_id: DocumentTargetSummaryDTO}`` for cross-module consumers.

        Documents missing or of another organization are omitted. The value is the
        one the approval threshold weighs (``weighed_value_async``), so a
        write-off, which asks for no price, still shows one.
        """

        if not target_ids:
            return {}

        lines_count_subq = (
            select(
                DocumentLine.document_id.label('doc_id'),
                func.count(DocumentLine.id).label('lines_count'),
            )
            .group_by(DocumentLine.document_id)
            .subquery()
        )

        rows = await db.execute(
            select(
                Document.id,
                Document.number,
                Document.type,
                Document.partner_snapshot['name'].astext.label('partner_name'),
                Document.total_net,
                Document.currency,
                Document.source_location_id,
                Document.target_location_id,
                Document.complete_on_approval,
                Document.scheduled_date,
                func.coalesce(lines_count_subq.c.lines_count, 0).label('lines_count'),
            )
            .outerjoin(lines_count_subq, lines_count_subq.c.doc_id == Document.id)
            .where(
                Document.id.in_(target_ids),
                Document.organization_id == org_id,
            )
        )
        rows_list = rows.all()

        # An unposted write-off has no price: weigh it by the layers it draws, as
        # the threshold does. Only these rows load their lines.
        weighed: dict[UUID, Decimal | None] = {}
        unpriced_scraps = [
            row.id
            for row in rows_list
            if row.total_net is None and dt.is_scrap(row.type)
        ]
        if unpriced_scraps:
            for doc in (
                await db.scalars(
                    select(Document)
                    .options(selectinload(Document.lines))
                    .where(
                        Document.id.in_(unpriced_scraps),
                        Document.organization_id == org_id,
                    )
                )
            ).all():
                weighed[doc.id] = await weighed_value_async(db, doc)

        # The first few lines' names, one query for every document asked about.
        numbered = (
            select(
                DocumentLine.document_id,
                DocumentLine.name,
                func.row_number()
                .over(
                    partition_by=DocumentLine.document_id,
                    order_by=(DocumentLine.line_number, DocumentLine.id),
                )
                .label('place'),
            )
            .where(
                DocumentLine.document_id.in_([row.id for row in rows_list]),
                DocumentLine.name.is_not(None),
            )
            .subquery()
        )
        line_names: dict[UUID, list[str]] = {}
        for document_id, name in await db.execute(
            select(numbered.c.document_id, numbered.c.name)
            .where(numbered.c.place <= 3)
            .order_by(numbered.c.document_id, numbered.c.place)
        ):
            line_names.setdefault(document_id, []).append(name)

        # core_api.locations has no batched lookup; at most 2 locations per doc.
        location_ids = {
            loc_id
            for row in rows_list
            for loc_id in (row.source_location_id, row.target_location_id)
            if loc_id is not None
        }
        location_name_by_id: dict[UUID, str] = {}
        for loc_id in location_ids:
            try:
                loc = await core_api.locations.get_async(db, org_id, loc_id)
            except Exception:  # noqa: BLE001 — an unreadable location only hides the route
                # The card hides the route.
                continue
            if loc is not None and loc.name:
                location_name_by_id[loc_id] = loc.name

        result: dict[UUID, Any] = {}
        for row in rows_list:
            src_name = (
                location_name_by_id.get(row.source_location_id)
                if row.source_location_id
                else None
            )
            tgt_name = (
                location_name_by_id.get(row.target_location_id)
                if row.target_location_id
                else None
            )
            summary = DocumentTargetSummaryDTO(
                id=row.id,
                number=row.number,
                type=row.type,
                partner_name=row.partner_name,
                # Net, as the approval threshold is set against and a purchase
                # order's summary reports; a write-off's is its layers' worth.
                total_value=(
                    row.total_net if row.total_net is not None else weighed.get(row.id)
                ),
                currency=row.currency,
                lines_count=int(row.lines_count or 0),
                line_names=line_names.get(row.id, []),
                source_location_name=src_name,
                target_location_name=tgt_name,
                posts_on_approval=bool(row.complete_on_approval),
                scheduled_date=row.scheduled_date,
            )
            result[row.id] = summary
        return result


warehouse_api = WarehouseAPI()

__all__ = [
    'DocumentChangeRefusedError',
    'DocumentCreate',
    'DocumentLineCreate',
    'OverReceiptRefusedError',
    'PostDispatch',
    'PostedDocument',
    'WarehouseAPI',
    'warehouse_api',
]
