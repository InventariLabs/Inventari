"""Module-safe access to stock and stock-lot operations."""

from __future__ import annotations

from collections.abc import AsyncIterator, Collection, Iterable, Sequence
from contextlib import asynccontextmanager
from datetime import date
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    DrawQuestionDTO,
    LotTraceDTO,
    PickGroupDTO,
    QuantConsumptionDTO,
    RecordPostDTO,
    ReservationDTO,
    ReservationResultDTO,
    ShelfContentsDTO,
    StockLotDetailDTO,
    StockLotDTO,
    StockQuantDTO,
    StockQuantRowDTO,
)
from app.core.public_api._access import reads, writes
from app.services import _stock_draw
from app.services._stock_reservation import (
    document_reservations_async,
    shelf_reservations_async,
)


class CoreStockAPI:
    """Public Core API for WMS stock operations."""

    @writes
    async def take_from_the_records_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        storage_location_id: UUID | None,
        quantity: Decimal,
        lot_id: UUID | None = None,
        owner_id: UUID | None = None,
        *,
        batchless: bool = False,
        undated: bool = False,
        require_active_lot: bool = True,
        any_owner: bool = False,
        removal_strategy: str | None = None,
        user_id: UUID | None = None,
        source_document_id: UUID | None = None,
        history_changes: dict[str, Any] | None = None,
        reference_type: str | None = None,
        reference_id: UUID | None = None,
        file_when_emptied: bool = False,
        expires_from: date | None = None,
    ) -> list[QuantConsumptionDTO]:
        """Take ``quantity`` off the records the draw plan names, one write each.

        The order is *removal_strategy*'s, the product's own by default. A named
        *lot_id* takes that batch and no other; ``require_active_lot=False`` also
        reaches a held batch (a scrap of a recalled one). *user_id*,
        *source_document_id* and *history_changes* go into each record's history.

        *owner_id* takes only that owner's goods, *any_owner* whatever stands there, and
        neither only the organization's own (``docs/subsystems/STOCK.md``).
        *storage_location_id* None takes from every shelf of the product. *expires_from*
        is read as in :meth:`plan_draw_async`.

        Nothing is written unless the whole quantity can be. On one shelf the refusal is
        a ``StockUnavailableError`` (a ``ValueError``) with a ``code``: ``NO_STOCK``,
        ``ALL_HELD`` or ``NOT_ENOUGH``; the message is translated, so branch on the
        code. On every shelf it is a plain ``ValueError``.

        The movements are written in the same call, one per shelf, batch and owner,
        naming *reference_type* and *reference_id*: a caller writes none of its own.
        Returns what was taken, by the same grain.

        *file_when_emptied* files a record the draw empties under the Consumed place,
        for a caller that uses stock up (a production run).
        """
        from app.services._stock_quant_ops import take_from_the_records_async

        breakdown = await take_from_the_records_async(
            db,
            organization_id,
            product_template_id,
            storage_location_id,
            quantity,
            lot_id=lot_id,
            owner_id=owner_id,
            batchless=batchless,
            undated=undated,
            require_active_lot=require_active_lot,
            any_owner=any_owner,
            removal_strategy=removal_strategy,
            user_id=user_id,
            source_document_id=source_document_id,
            history_changes=history_changes,
            reference_type=reference_type,
            reference_id=reference_id,
            file_when_emptied=file_when_emptied,
            expires_from=expires_from,
        )
        return [
            QuantConsumptionDTO(
                lot_id=c.lot_id,
                consumed=c.consumed,
                location_id=c.storage_location_id,
                owner_id=c.owner_id,
                expiry_date=c.expiry_date,
                record_id=c.record_id,
            )
            for c in breakdown
        ]

    @reads
    async def free_for_draws_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        questions: Sequence[DrawQuestionDTO],
    ) -> list[Decimal]:
        """What :meth:`plan_draw_async` could draw, for many questions, in order."""
        return await _stock_draw.free_for_draws_async(db, organization_id, questions)

    @reads
    async def plan_draw_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        storage_location_id: UUID | None,
        quantity: Decimal | None,
        *,
        removal_strategy: str | None = None,
        owner_id: UUID | None = None,
        any_owner: bool = False,
        lot_id: UUID | None = None,
        batchless: bool = False,
        undated: bool = False,
        require_active_lot: bool = True,
        by_record: bool = False,
        except_document_id: UUID | None = None,
        among_shelves: Sequence[UUID] | None = None,
        expires_from: date | None = None,
    ) -> list[QuantConsumptionDTO]:
        """Plan the draw ``take_from_the_records_async`` would make, read-only.

        Same candidates, order (the product's own strategy when *removal_strategy* is
        None), owner and batch rules as the taking call. A plan that falls short is not
        refused: it names what there is. *quantity* None plans everything free.
        *except_document_id* does not count that document's own reservations against it.

        Returns the take summed per (shelf, batch, owner), in the order first drawn on,
        or with *by_record* one entry per stock record, naming its ``record_id``.
        *expires_from* passes over records that expire before that day and those with no
        expiry date.

        Nothing is locked or reserved: the stock may go to someone else before the
        taking call runs.
        """
        from app.services._stock_draw import plan_draw_async
        from app.services._stock_quant_ops import _by_grain

        plan = await plan_draw_async(
            db,
            organization_id,
            product_template_id,
            storage_location_id,
            quantity,
            strategy=removal_strategy,
            owner_id=owner_id,
            any_owner=any_owner,
            lot_id=lot_id,
            batchless=batchless,
            undated=undated,
            require_active_lot=require_active_lot,
            except_document_id=except_document_id,
            among_shelves=among_shelves,
            expires_from=expires_from,
        )
        if by_record:
            return [
                QuantConsumptionDTO(
                    lot_id=draw.lot_id,
                    consumed=draw.quantity,
                    location_id=draw.storage_location_id,
                    owner_id=draw.owner_id,
                    record_id=draw.record_id,
                )
                for draw in plan.draws
            ]
        return [
            QuantConsumptionDTO(
                lot_id=lot,
                consumed=taken,
                location_id=shelf,
                owner_id=owner,
            )
            for (shelf, lot, owner), taken in _by_grain(plan.draws).items()
        ]

    @asynccontextmanager
    @writes
    async def posting_scope_async(
        self, db: AsyncSession, *, document_date: date | None = None
    ) -> AsyncIterator[None]:
        """The scope an operation that posts many lines runs in.

        What every line asks again (the organization, a unit, a shelf and its type) is
        read once, and the rows the posting appends (movements, cost layers, record
        history, the journal) are written as sets when the block ends, or earlier if
        something reads them. The block must end before the caller commits. Nesting
        joins the outer block.

        *document_date* is the day of the document the block posts, on the
        organization's calendar: its movements and cost layers count from that day
        in the reports about a date. Without it they count from the moment they
        are recorded, unless an outer block named a day.
        """
        from app.core.posting_batch import dated_posting, posting_batch
        from app.core.read_scope import reference_reads

        with reference_reads(db), dated_posting(db, document_date):
            async with posting_batch(db):
                yield

    @asynccontextmanager
    @reads
    async def ask_what_each_grain_has_free_once_async(
        self, db: AsyncSession, organization_id: UUID
    ) -> AsyncIterator[None]:
        """Defer the shortage check of ``post_movement_async`` to the end of the block.

        Each movement is otherwise checked as it is written: the grain it left must
        still cover its reservations. Here one read answers for all of them when the
        block ends normally, raising the same ``StockUnavailableError``, and a grain
        that a later line brought back is not refused. Leave the block before
        committing. Nesting joins the outer block.
        """
        from app.services._stock_quant_ops import ask_what_each_grain_has_free_once

        async with ask_what_each_grain_has_free_once(db, organization_id):
            yield

    @writes
    async def lock_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        *,
        keys: Iterable[tuple[UUID, UUID | None]] = (),
        reserved_for_document_id: UUID | None = None,
    ) -> None:
        """Lock every group of stock an operation will write, before the first write.

        Call it first when writing more than one group (a document's lines, both ends of
        a move): two operations taking the same groups in different orders would
        otherwise deadlock. *keys* are ``(product_template_id, storage_location_id)``; a
        location of ``None`` is every shelf of the product. *reserved_for_document_id*
        adds the groups that document's reservations hold.

        The lock is on each group's anchor, created here for a named shelf that has
        none, and lasts until the transaction ends.
        """
        from app.services._stock_quant_ops import lock_stock_async

        await lock_stock_async(
            db,
            organization_id,
            keys=keys,
            reserved_for_document_id=reserved_for_document_id,
        )

    @writes
    async def post_movement_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        quantity: Decimal,
        *,
        from_location_id: UUID | None = None,
        to_location_id: UUID | None = None,
        lot_id: UUID | None = None,
        owner_id: UUID | None = None,
        require_active_lot: bool = True,
        reference_type: str,
        reference_id: UUID,
        created_by: UUID | None = None,
        records: Sequence[RecordPostDTO] = (),
    ) -> list[QuantConsumptionDTO]:
        """State the records a movement is and write the movement, together.

        For a module that moves stock itself: ``stock_moves.create_async`` writes a
        movement without touching a record, so the two could disagree.

        *to* alone receives, *from* alone issues, both transfer; neither is a
        ``TypeError``. *lot_id* None is the stock without a batch, *owner_id* None the
        organization's own. ``require_active_lot=False`` lets a held batch be carried
        rather than consumed.

        *records* are stated inside the same locks. The history of a record topped up
        with goods the caller bought must say ``purchase: True``, which the reports of
        what was spent count. Valuation stays with the caller.

        Raises ``StockUnavailableError`` (a ``ValueError``) when what leaves would leave
        the grain's reservations uncovered; the caller must then roll back.
        """
        from app.services._stock_quant_ops import post_movement_async

        posted = await post_movement_async(
            db,
            organization_id,
            product_template_id,
            quantity,
            from_location_id=from_location_id,
            to_location_id=to_location_id,
            lot_id=lot_id,
            owner_id=owner_id,
            require_active_lot=require_active_lot,
            reference_type=reference_type,
            reference_id=reference_id,
            created_by=created_by,
            records=records,
        )
        return [
            QuantConsumptionDTO(
                lot_id=p.lot_id,
                consumed=p.consumed,
                location_id=p.storage_location_id,
                owner_id=p.owner_id,
            )
            for p in posted
        ]

    @writes
    async def get_or_create_lot_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        name: str,
        is_serial: bool = False,
        expiry_date: date | None = None,
        production_date: date | None = None,
        use_by_date: date | None = None,
    ) -> UUID:
        from app.services._stock_lot_ops import get_or_create_lot_async

        lot = await get_or_create_lot_async(
            db,
            organization_id,
            product_template_id,
            name,
            is_serial=is_serial,
            expiry_date=expiry_date,
            production_date=production_date,
            use_by_date=use_by_date,
        )
        return lot.id

    @reads
    async def list_quants_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID | None = None,
        storage_location_id: UUID | None = None,
        product_template_ids: list[UUID] | None = None,
        storage_location_ids: list[UUID] | None = None,
        drawable_only: bool = False,
        hidden_tags: set[str] | None = None,
    ) -> list[StockQuantDTO]:
        """The quants of the shelves.

        ``drawable_only`` leaves out the batches a draw would refuse (held, quarantined,
        recalled, expired). ``hidden_tags`` (``module_sdk.hidden_module_tags_async``)
        leaves out the products a general report hides.
        """
        from app.services._stock_quant_query import list_quants_async

        # The rows use the view's column name for the shelf, the DTO the API's.
        return [
            StockQuantDTO.model_validate(
                {**q._mapping, 'location_id': q.storage_location_id}
            )
            for q in await list_quants_async(
                db,
                organization_id,
                product_template_id,
                storage_location_id,
                product_template_ids,
                storage_location_ids,
                drawable_only,
                hidden_tags,
            )
        ]

    @reads
    async def quantities_by_shelf_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        storage_location_ids: list[UUID] | None = None,
        hidden_tags: set[str] | None = None,
    ) -> dict[UUID, dict[UUID, Decimal]]:
        """Shelf -> product -> quantity, batches and owners summed together.

        Summed in the database: an organization can have hundreds of thousands of
        groups, too many to add up over ``list_quants_async``. ``storage_location_ids``
        None reads the whole organization; ``hidden_tags`` works as in
        ``list_quants_async``.
        """
        from app.services._stock_quant_query import quantities_by_shelf_async

        return await quantities_by_shelf_async(
            db, organization_id, storage_location_ids, hidden_tags
        )

    @reads
    async def shelf_contents_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_ids: Collection[UUID] = (),
    ) -> list[ShelfContentsDTO]:
        """What stands on every shelf, told in one row per shelf.

        How many products stand there, the one when it is one, and the quantities of
        *product_template_ids*. For a reader of a whole floor, where
        ``list_quants_async`` would return hundreds of thousands of groups.
        """
        from app.services._stock_quant_query import shelf_contents_async

        return await shelf_contents_async(db, organization_id, product_template_ids)

    @reads
    async def list_quant_rows_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        *,
        product_template_id: UUID | None = None,
        location_id: UUID | None = None,
        lot_id: UUID | None = None,
        include_empty: bool = False,
        search: str | None = None,
        limit: int = 200,
        offset: int = 0,
        count_cap: int | None = None,
    ) -> tuple[list[StockQuantRowDTO], int]:
        """A page of the stock list, and its count (stopped at ``count_cap``)."""
        from app.services.stock_quants_service import list_rows_for_org_async

        return await list_rows_for_org_async(
            db,
            organization_id,
            product_template_id=product_template_id,
            location_id=location_id,
            lot_id=lot_id,
            include_empty=include_empty,
            search=search,
            limit=limit,
            offset=offset,
            count_cap=count_cap,
        )

    @reads
    async def list_lots_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID | None = None,
        product_template_ids: Collection[UUID] | None = None,
    ) -> list[StockLotDTO]:
        """Every batch of the organization, or of the products named.

        A product's batch history grows without limit. To find a known batch use
        ``get_lot_async``, ``get_lot_by_name_async`` or ``get_lots_by_ids_async``.
        """
        from app.services._stock_lot_ops import list_lots_async as svc_list_lots_async

        return [
            StockLotDTO.model_validate(lot)
            for lot in await svc_list_lots_async(
                db, organization_id, product_template_id, product_template_ids
            )
        ]

    @reads
    async def get_lot_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        lot_id: UUID,
    ) -> StockLotDTO | None:
        """One batch by its id, or None when this organization has none of it."""
        from app.services._stock_lot_ops import get_lot_async as svc_get_lot_async

        lot = await svc_get_lot_async(db, organization_id, lot_id)
        return StockLotDTO.model_validate(lot) if lot is not None else None

    @reads
    async def get_lot_by_name_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        name: str,
    ) -> StockLotDTO | None:
        """One batch of a product by the name its label carries, or None."""
        from app.services._stock_lot_ops import (
            get_lot_by_name_async as svc_get_lot_by_name_async,
        )

        lot = await svc_get_lot_by_name_async(
            db, organization_id, product_template_id, name
        )
        return StockLotDTO.model_validate(lot) if lot is not None else None

    @reads
    async def get_lots_by_ids_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        lot_ids: Sequence[UUID],
    ) -> list[StockLotDTO]:
        """The batches those ids name, read in one statement.

        An id of another organization's, or one no batch carries, is absent.
        """
        from app.services._stock_lot_ops import (
            get_lots_by_ids_async as svc_get_lots_by_ids_async,
        )

        return [
            StockLotDTO.model_validate(lot)
            for lot in await svc_get_lots_by_ids_async(db, organization_id, lot_ids)
        ]

    @reads
    async def get_lot_detail_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        lot_id: UUID,
    ) -> StockLotDetailDTO | None:
        from app.services._stock_lot_ops import get_lot_detail_async

        return await get_lot_detail_async(db, organization_id, lot_id)

    @reads
    async def trace_lot_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        lot_id: UUID,
        *,
        lang: str = 'en',
    ) -> LotTraceDTO | None:
        """The batch's suppliers and customers, and those of what was made of it."""
        from app.services.lot_trace_service import trace_lot_async

        return await trace_lot_async(db, organization_id, lot_id, lang=lang)

    @reads
    async def list_lot_rows_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        *,
        product_template_id: UUID | None = None,
        status: str | None = None,
        limit: int = 200,
        offset: int = 0,
    ) -> tuple[list[StockLotDetailDTO], int]:
        from app.services._stock_lot_ops import list_lot_rows_async

        return await list_lot_rows_async(
            db,
            organization_id,
            product_template_id=product_template_id,
            status=status,
            limit=limit,
            offset=offset,
        )

    @writes
    async def set_lot_status_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        lot_id: UUID,
        status: str,
        reason: str | None = None,
        user_id: UUID | None = None,
    ) -> StockLotDTO | None:
        from app.services._stock_lot_ops import set_lot_status_async

        lot = await set_lot_status_async(
            db, organization_id, lot_id, status, reason, user_id
        )
        return StockLotDTO.model_validate(lot) if lot is not None else None

    @writes
    async def set_lot_expiry_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        lot_id: UUID,
        expiry_date: date | None,
        *,
        rejected_expiry_date: date | None = None,
        document_number: str | None = None,
        user_id: UUID | None = None,
    ) -> StockLotDTO | None:
        """Give or clear a batch's expiry date as a person chose it, in the audit log.

        The records holding the batch under its old date take the new one; a
        record with a date of its own (an opened package) keeps it.
        ``rejected_expiry_date`` is the other date that was on offer. The
        choice is journalled even when it kept the date the batch had.
        Returns None when the organization has no such batch.
        """
        from app.services._stock_lot_ops import set_lot_expiry_async

        lot = await set_lot_expiry_async(
            db,
            organization_id,
            lot_id,
            expiry_date,
            rejected_expiry_date=rejected_expiry_date,
            document_number=document_number,
            user_id=user_id,
        )
        return StockLotDTO.model_validate(lot) if lot is not None else None

    @staticmethod
    @reads
    def resolve_removal_strategy(
        template: object | None,
        override: str | None = None,
    ) -> str:
        """Pick FIFO/FEFO: *override*, then the product's strategy, then the default."""
        from app.services.stock_strategy import resolve_removal_strategy

        return resolve_removal_strategy(cast(Any, template), override=override)

    @writes
    async def quarantine_lot_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        lot_id: UUID,
        reason: str | None = None,
        *,
        user_id: UUID | None = None,
    ) -> StockLotDTO | None:
        """Set a lot's status to QUARANTINED — blocks consumption/reservation.

        Its stock still exists but cannot be consumed, reserved or picked until
        released. The reason goes into the lot's ``meta_data`` and the journal, the
        latter under *user_id*.
        """
        from app.services._stock_lot_ops import quarantine_lot_async as svc

        lot = await svc(db, organization_id, lot_id, reason, user_id=user_id)
        return StockLotDTO.model_validate(lot) if lot else None

    @writes
    async def release_lot_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        lot_id: UUID,
        *,
        user_id: UUID | None = None,
    ) -> StockLotDTO | None:
        """Release a quarantined/held lot back to ACTIVE status.

        The release is journalled under *user_id*.
        """
        from app.services._stock_lot_ops import release_lot_async as svc

        lot = await svc(db, organization_id, lot_id, user_id=user_id)
        return StockLotDTO.model_validate(lot) if lot else None

    @writes
    async def reserve_for_document_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        location_id: UUID | None,
        needed_qty: Decimal,
        removal_strategy: str | None = None,
        *,
        document_id: UUID,
        document_line_id: UUID | None = None,
        lot_id: UUID | None = None,
        batchless: bool = False,
        undated: bool = False,
        require_active_lot: bool = True,
    ) -> ReservationResultDTO:
        """Atomically reserve stock for one document, under the groups' anchors.

        Each grain drawn on gets a reservation row of this document, named in the
        result's slices, so ``release_for_document_async`` releases nobody else's hold.
        *removal_strategy* None follows the product's own. *lot_id* reserves that batch
        alone; ``require_active_lot=False`` allows it whatever its status, for a line
        that takes a held batch out by name.
        """
        from app.services._stock_reservation import (
            reserve_for_document_async as reserve,
        )

        return await reserve(
            db,
            organization_id,
            product_template_id,
            location_id,
            needed_qty,
            removal_strategy=removal_strategy,
            document_id=document_id,
            document_line_id=document_line_id,
            lot_id=lot_id,
            batchless=batchless,
            undated=undated,
            require_active_lot=require_active_lot,
        )

    @reads
    async def held_quantity_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        location_id: UUID | None,
        *,
        document_ids: Sequence[UUID] | None = None,
    ) -> Decimal:
        """How much of this product on this shelf the named documents hold.

        Without *document_ids*, every document's holds. A caller uses it to tell its own
        kind of hold (a receipt's quarantine) from other documents' promises.
        """
        from app.services._stock_reservation import held_quantity_async

        return await held_quantity_async(
            db,
            organization_id,
            product_template_id,
            location_id,
            document_ids=document_ids,
        )

    @reads
    async def list_document_reservations_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        document_id: UUID,
    ) -> list[ReservationDTO]:
        """Every reservation row *document_id* holds, with its line named.

        One row per hold, not a sum per product: the receipt detail shows what each line
        still holds in quarantine.
        """
        return await document_reservations_async(db, organization_id, document_id)

    @reads
    async def list_shelf_reservations_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        location_ids: Collection[UUID],
    ) -> list[ReservationDTO]:
        """Every reservation row on the named shelves, with its document named."""
        return await shelf_reservations_async(db, organization_id, location_ids)

    @writes
    async def release_unbacked_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        location_id: UUID | None,
        leaving_quantity: Decimal,
        *,
        document_ids: Sequence[UUID] | None = None,
    ) -> Decimal:
        """Release only the hold the remaining stock cannot cover.

        The reservations on a group belong to documents, and what stays behind usually
        still covers them. Only the uncovered part is released, newest hold first.

        *document_ids* narrows what may be released to those documents' holds; stock
        free of every document's hold still decides how much is uncovered.

        Returns how much was released.
        """
        from app.services._stock_reservation import release_unbacked_async

        return await release_unbacked_async(
            db,
            organization_id,
            product_template_id,
            location_id,
            leaving_quantity,
            document_ids=document_ids,
        )

    @writes
    async def release_for_document_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        document_id: UUID,
    ) -> None:
        """Release all reservations of one document, and no other's."""
        from app.services._stock_reservation import release_for_document_async

        await release_for_document_async(db, organization_id, document_id)

    @writes
    async def release_for_document_line_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        document_id: UUID,
        document_line_id: UUID,
        *,
        keep: Decimal = Decimal('0'),
    ) -> Decimal:
        """Release one document line's hold down to *keep*, newest rows first.

        *keep* is in the product's stock unit; ``0`` releases the whole hold. Other
        lines' and documents' reservations stand, and nothing is reserved when the line
        holds *keep* or less. Returns how much was released.
        """
        from app.services._stock_reservation import (
            release_for_document_line_async,
        )

        return await release_for_document_line_async(
            db, organization_id, document_id, document_line_id, keep=keep
        )

    @reads
    async def find_best_pick_group_for_picking_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        storage_location_id: UUID | None = None,
        owner_id: UUID | None = None,
        *,
        except_document_id: UUID | None = None,
    ) -> PickGroupDTO | None:
        """The group and lot to plan a picking line from, in the product's removal
        order.

        None when no shelf of the product has stock available. ``owner_id=None``
        considers own stock only. *except_document_id* does not count that document's
        own reservations against it.
        """
        from app.services._stock_quant_query import (
            find_best_pick_group_for_picking_async,
        )

        return await find_best_pick_group_for_picking_async(
            db,
            organization_id,
            product_template_id,
            storage_location_id,
            owner_id,
            except_document_id=except_document_id,
        )
