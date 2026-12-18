from __future__ import annotations

from collections.abc import Mapping
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.context import ModuleContext, build_module_context
from app.core.contracts import (
    DocumentLineToPostDTO,
    DocumentToPostDTO,
    QuantConsumptionDTO,
)
from app.core.interceptors import InterceptorError, ItemInterceptor, StorageInterceptor
from app.core.logging import get_logger
from app.core.module_scope import get_context_tags_of
from app.core.public_api import core_api
from app.i18n.service import (
    get_current_lang,
    get_error_message,
    get_module_error_message,
)

logger = get_logger(__name__)


def _incoming_status(changes: Mapping[str, object]) -> str | None:
    """The equipment status an update is trying to write, if any."""
    meta_data = changes.get('meta_data') or changes.get('metadata')
    if not isinstance(meta_data, dict):
        return None
    namespace = meta_data.get('equipment')
    if not isinstance(namespace, dict):
        return None
    value = namespace.get('equipment_status')
    return str(value) if value else None


async def _filed_as_equipment(
    data: Mapping[str, object], context: ModuleContext
) -> bool:
    """Whether the record is filed under a category the equipment module owns."""
    category_id = data.get('category_id')
    if category_id is None or not context.organization_id:
        return False
    category = await core_api.categories.get_by_id_async(
        context._db, UUID(str(context.organization_id)), UUID(str(category_id))
    )
    return category is not None and category.context_tag in get_context_tags_of(
        'equipment'
    )


class EquipmentItemInterceptor(ItemInterceptor):
    """Block deleting, consuming and discarding an asset that is checked out."""

    priority = 50

    async def before_create(
        self, data: dict[str, Any], context: ModuleContext
    ) -> dict[str, Any]:
        # Seed a default ``equipment_status`` of AVAILABLE so the
        # dashboard ``by_status`` breakdown does not surface UNKNOWN for
        # freshly-created assets. The value is only written when:
        #   1. The item already carries an ``equipment`` namespace in its
        #      metadata (i.e. it is being created through one of the
        #      equipment-specific paths: bulk-create, import, AddEquipment),
        #      or it is filed under an equipment-tagged category — the
        #      assets list claims such a record whether or not a door that
        #      knows nothing of equipment (a goods receipt) opened it.
        #      Without this guard the interceptor would pollute every
        #      neutral item (food, documents, etc.) with an empty
        #      ``equipment`` namespace and break tests like
        #      ``test_create_item_normalizes_metadata_and_units``.
        #   2. The caller did not already set ``equipment_status``.
        incoming = data.get('meta_data') or data.get('metadata')
        meta_data: dict[str, Any] = incoming if isinstance(incoming, dict) else {}
        equipment_ns = meta_data.get('equipment')
        if not isinstance(equipment_ns, dict):
            if not await _filed_as_equipment(data, context):
                return data
            meta_data = dict(meta_data)
            equipment_ns = {}
        if not equipment_ns.get('equipment_status'):
            equipment_ns['equipment_status'] = 'AVAILABLE'
        meta_data['equipment'] = equipment_ns
        # Normalise both keys so downstream code reading either one sees
        # the same mutated dict (some call sites use ``meta_data``, others
        # ``metadata``).
        data['meta_data'] = meta_data
        if 'metadata' in data:
            data['metadata'] = meta_data
        return data

    async def before_update(
        self, item_id: UUID, changes: dict[str, Any], context: ModuleContext
    ) -> dict[str, Any]:
        """Keep the status and the assignment telling the same story.

        Deployment is the shadow of an open assignment: checkout sets the
        status, checkin clears it. Setting it by hand — from the status menu,
        the edit form, or a plain item PATCH — produced a row with an empty
        "checked out to" column and two counters disagreeing about the same
        asset, with nothing in the history to explain it.

        The mirror case is guarded too: an asset cannot be marked available
        while someone still holds it, which would hide an open assignment.

        A row already carrying the status being written is left alone: an
        asset in that state must stay editable.
        """
        status = _incoming_status(changes)
        if status not in ('DEPLOYED', 'AVAILABLE'):
            return changes

        db = context._db
        if db is None or not context.organization_id:
            return changes

        from app.core.public_api import core_api
        from app.modules.equipment.models import EquipmentAssignment

        org_id = UUID(str(context.organization_id))
        item = await core_api.items.get_async(db, org_id, item_id)
        current = (
            ((item.meta_data or {}).get('equipment') or {}).get('equipment_status')
            if item is not None
            else None
        )
        if current == status:
            return changes

        active = (
            (
                await db.execute(
                    select(EquipmentAssignment).where(
                        EquipmentAssignment.item_id == item_id,
                        EquipmentAssignment.organization_id == context.organization_id,
                        EquipmentAssignment.checked_in_at.is_(None),
                    )
                )
            )
            .scalars()
            .first()
        )
        if status == 'DEPLOYED' and active is None:
            raise InterceptorError(
                get_error_message(
                    'equipment_deploy_requires_checkout', get_current_lang()
                ),
                error_code='EQUIPMENT_NOT_ASSIGNED',
            )
        if status == 'AVAILABLE' and active is not None:
            raise InterceptorError(
                get_error_message('equipment_still_assigned', get_current_lang()),
                error_code='EQUIPMENT_ASSIGNED',
            )
        return changes

    async def before_delete(self, item_id: UUID, context: ModuleContext) -> None:
        await _refuse_while_checked_out(item_id, context)

    async def before_consume(
        self, item_id: UUID, quantity: Decimal, context: ModuleContext
    ) -> None:
        await _refuse_while_checked_out(item_id, context)

    async def before_discard(
        self, item_id: UUID, quantity: Decimal, context: ModuleContext
    ) -> None:
        await _refuse_while_checked_out(item_id, context)


async def _refuse_while_checked_out(item_id: UUID, context: ModuleContext) -> None:
    await _refuse_any_while_checked_out({item_id}, context)


async def _open_assignment_item_ids_async(
    item_ids: set[UUID], context: ModuleContext
) -> set[UUID]:
    """Which of *item_ids* somebody still holds, by an open assignment."""
    from app.modules.equipment.models import EquipmentAssignment

    if not item_ids or not context.organization_id:
        return set()

    db = context._db
    if db is None:
        return set()

    result = await db.execute(
        select(EquipmentAssignment.item_id).where(
            EquipmentAssignment.item_id.in_(item_ids),
            EquipmentAssignment.organization_id == context.organization_id,
            EquipmentAssignment.checked_in_at.is_(None),
        )
    )
    return set(result.scalars().all())


async def _refuse_any_while_checked_out(
    item_ids: set[UUID], context: ModuleContext
) -> None:
    """Keep held assets in the register: their return comes first."""
    from app.modules.equipment.models import EquipmentAssignment

    if not item_ids or not context.organization_id:
        return

    db = context._db
    if db is None:
        return

    result = await db.execute(
        select(EquipmentAssignment.id).where(
            EquipmentAssignment.item_id.in_(item_ids),
            EquipmentAssignment.organization_id == context.organization_id,
            EquipmentAssignment.checked_in_at.is_(None),
        )
    )
    if result.scalars().first() is not None:
        # Same wording (and language) as the retire guard in
        # _maintenance_service — one situation, one message.
        raise InterceptorError(
            get_error_message('equipment_still_assigned', get_current_lang()),
            error_code='EQUIPMENT_ASSIGNED',
        )


#: Document types whose posting takes the goods off the register. A transfer
#: only moves them between shelves and leaves the record held; a correction's
#: direction is not on the document a pre-post check is given.
_DOCUMENT_OUTFLOWS = frozenset({'OUT', 'INTERNAL_OUT', 'SCRAP'})


async def refuse_a_checked_out_asset_leaving_async(
    db: AsyncSession, org_id: UUID, document: DocumentToPostDTO
) -> None:
    """Refuse a document outflow that carries an asset somebody still holds.

    Dispatch, internal issue and write-off take goods off the shelf through
    the document executor, which asks no item interceptor. The warehouse asks
    this pre-post check before any of them moves stock, so the record stays on
    the register with its open assignment until the asset is returned. The
    records checked are the ones the draw will take: a posting goes by product
    and shelf in the removal order, not by the record a line happens to name,
    so two identical units are told apart by what actually leaves.
    """
    if document.type not in _DOCUMENT_OUTFLOWS:
        return
    context = build_module_context(db, org_id)
    named_ids = {line.item_id for line in document.lines if line.item_id is not None}
    drawn_ids = await _records_the_draw_takes_async(db, org_id, document)
    held = await _open_assignment_item_ids_async(named_ids | set(drawn_ids), context)
    if not held:
        return
    if named_ids & held:
        raise InterceptorError(
            get_error_message('equipment_still_assigned', get_current_lang()),
            error_code='EQUIPMENT_ASSIGNED',
        )
    drawn = next(item_id for item_id in drawn_ids if item_id in held)
    item = await core_api.items.get_async(db, org_id, drawn)
    raise InterceptorError(
        get_error_message(
            'equipment_still_assigned_by_removal_order',
            get_current_lang(),
            asset=item.name if item is not None else '',
        ),
        error_code='EQUIPMENT_ASSIGNED',
    )


async def _records_the_draw_takes_async(
    db: AsyncSession, org_id: UUID, document: DocumentToPostDTO
) -> list[UUID]:
    """The records the posting's draws will take, in the order they are taken.

    The executor plans one draw per line, in line order, against the shelf the
    earlier lines have already left. A two-line posting therefore cannot be
    judged by planning each line against the untouched shelf: both plans name
    the same first record, while the second draw reaches whatever stands next
    in the removal order.

    Each product and shelf is planned whole once, in the executor's removal
    order, and a line takes its share from that plan in memory; the next line
    sees what the earlier ones left. A scrap that names a batch may reach a
    held batch no ordinary draw touches, so that batch is planned on its own
    terms as well. A line says how much is being posted in ``done_quantity``
    once the posting starts; a line posting nothing draws nothing. A line
    without a product or a shelf comes off its own record alone, which the
    caller already checks.
    """
    remaining: dict[UUID, Decimal] = {}
    by_place: dict[tuple[UUID, UUID], list[QuantConsumptionDTO]] = {}
    by_lot: dict[tuple[UUID, UUID, UUID], list[QuantConsumptionDTO]] = {}
    taken: list[UUID] = []

    def remember(draws: list[QuantConsumptionDTO]) -> None:
        for draw in draws:
            if draw.record_id is not None:
                remaining.setdefault(draw.record_id, draw.consumed)

    for line in document.lines:
        quantity = line.done_quantity or Decimal('0')
        if quantity <= 0:
            continue
        item = (
            await core_api.items.get_async(db, org_id, line.item_id)
            if line.item_id is not None
            else None
        )
        template_id = line.product_template_id or (
            item.template_id if item is not None else None
        )
        if template_id is None:
            continue
        shelf_id = (
            line.source_location_id
            or document.source_location_id
            or (item.location_id if item is not None else None)
        )
        if shelf_id is None:
            continue
        place = (template_id, shelf_id)
        if place not in by_place:
            by_place[place] = await core_api.stock.plan_draw_async(
                db,
                org_id,
                template_id,
                shelf_id,
                None,
                # The executor takes whose goods stand on the shelf, not only
                # the organization's own, so the plan is asked at the same
                # scope.
                any_owner=True,
                by_record=True,
            )
            remember(by_place[place])
        candidates = await _the_line_draw_candidates_async(
            db,
            org_id,
            document,
            line,
            template_id=template_id,
            shelf_id=shelf_id,
            whole=by_place[place],
            by_lot=by_lot,
            remaining=remaining,
        )
        stock_quantity = await core_api.uoms.to_stock_uom_async(
            db, org_id, template_id, quantity, line.uom_id
        )
        wanted = stock_quantity
        for draw in candidates:
            if wanted <= 0:
                break
            if draw.record_id is None:
                continue
            available = remaining.get(draw.record_id, Decimal('0'))
            if available <= 0:
                continue
            take = min(available, wanted)
            remaining[draw.record_id] = available - take
            wanted -= take
            taken.append(draw.record_id)
    return taken


async def _the_line_draw_candidates_async(
    db: AsyncSession,
    org_id: UUID,
    document: DocumentToPostDTO,
    line: DocumentLineToPostDTO,
    *,
    template_id: UUID,
    shelf_id: UUID,
    whole: list[QuantConsumptionDTO],
    by_lot: dict[tuple[UUID, UUID, UUID], list[QuantConsumptionDTO]],
    remaining: dict[UUID, Decimal],
) -> list[QuantConsumptionDTO]:
    """The records a line may take from, in the order it takes them.

    A line naming no batch draws from the whole shelf plan. One naming a batch
    draws from that batch alone; a scrap may also reach the batch whatever
    state it is in, so a held batch no ordinary draw touches is planned on its
    own terms.
    """
    lot_id = await _the_batch_the_line_names_async(db, org_id, line)
    if lot_id is None:
        return whole
    candidates = [draw for draw in whole if draw.lot_id == lot_id]
    if document.type != 'SCRAP':
        return candidates
    lot = (template_id, shelf_id, lot_id)
    if lot not in by_lot:
        by_lot[lot] = await core_api.stock.plan_draw_async(
            db,
            org_id,
            template_id,
            shelf_id,
            None,
            any_owner=True,
            lot_id=lot_id,
            require_active_lot=False,
            by_record=True,
        )
        for draw in by_lot[lot]:
            if draw.record_id is not None:
                remaining.setdefault(draw.record_id, draw.consumed)
    named = {draw.record_id for draw in candidates}
    return candidates + [draw for draw in by_lot[lot] if draw.record_id not in named]


async def _the_batch_the_line_names_async(
    db: AsyncSession, org_id: UUID, line: DocumentLineToPostDTO
) -> UUID | None:
    """The batch an outflow line takes by name, as the executor looks it up.

    A line names its batch in the serial or batch number, and only a line
    with a product of its own resolves one; the executor creates no batch for
    an outflow, it finds the one already there.
    """
    lot_name = line.serial_number or line.batch_number
    if not lot_name or not line.product_template_id:
        return None
    lot = await core_api.stock.get_lot_by_name_async(
        db, org_id, line.product_template_id, lot_name
    )
    return lot.id if lot is not None else None


class CheckoutPlaceStorageGuard(StorageInterceptor):
    """Veto deleting a place a returned asset was checked out to.

    ``EquipmentAssignment.checkout_location_id`` is ``ON DELETE SET NULL``, so
    a delete after the return would blank the holder line of that past
    checkout in the asset's timeline. The assignment is the asset's own
    history, like a stock move is the register's: the place is archived, not
    deleted, once it appears in it.

    Only a closed assignment is asked here. An open one is a record standing
    in the place — the core delete guard counts the placements its counts
    read, so it refuses that place as one holding a record, with the same
    answer the row's own number gives, before any module guard runs. This
    guard answers for what no count shows: the history left when the asset is
    back home.
    """

    priority = 40

    async def before_delete(self, storage_id: UUID, context: ModuleContext) -> None:
        db = context._db
        if db is None or not context.organization_id:
            return

        from .models import EquipmentAssignment

        count = await db.scalar(
            select(func.count())
            .select_from(EquipmentAssignment)
            .where(
                EquipmentAssignment.organization_id == context.organization_id,
                EquipmentAssignment.checkout_location_id == storage_id,
                EquipmentAssignment.checked_in_at.is_not(None),
            )
        )
        if not count:
            return

        raise InterceptorError(
            get_module_error_message(
                'equipment', 'storage_delete_blocked_by_checkouts'
            ),
            error_code='STORAGE_HAS_EQUIPMENT_CHECKOUTS',
            details={'checkouts': count},
        )
