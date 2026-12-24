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
from app.core.exceptions import rejection_code
from app.core.interceptors import InterceptorError, ItemInterceptor, StorageInterceptor
from app.core.logging import get_logger
from app.core.module_scope import get_context_tags_of
from app.core.public_api import core_api
from app.i18n.service import (
    get_current_lang,
    get_error_message,
    get_module_error_message,
)

from ._inspection_state import has_open_failure_async
from .status_machine import OUT_OF_USE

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


def _with_status(changes: Mapping[str, object], status: str) -> dict[str, object]:
    """*changes* writing *status*, whatever else they write."""
    key = 'metadata' if 'metadata' in changes else 'meta_data'
    incoming = changes.get(key)
    meta_data = incoming if isinstance(incoming, dict) else {}
    namespace = meta_data.get('equipment')
    equipment_ns = {
        **(namespace if isinstance(namespace, dict) else {}),
        'equipment_status': status,
    }
    return {**changes, key: {**meta_data, 'equipment': equipment_ns}}


def _refusal(key: str) -> InterceptorError:
    return InterceptorError(
        get_error_message(key, get_current_lang()), error_code=rejection_code(key)
    )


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
        # A new asset given no status starts AVAILABLE, so the dashboard does not
        # count it as UNKNOWN. Only a record with an ``equipment`` namespace or one filed
        # under an equipment category gets it: the assets list claims the latter
        # even when a goods receipt created it. Any other item must not gain an
        # empty ``equipment`` namespace.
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
        elif equipment_ns['equipment_status'] == OUT_OF_USE:
            raise _refusal('equipment_status_out_of_use_by_inspection')
        meta_data['equipment'] = equipment_ns
        # Both keys point at the one mutated dict, because callers read either.
        data['meta_data'] = meta_data
        if 'metadata' in data:
            data['metadata'] = meta_data
        return data

    async def before_update(
        self, item_id: UUID, changes: dict[str, Any], context: ModuleContext
    ) -> dict[str, Any]:
        """Keep the status telling the same story as the records behind it.

        Checkout sets DEPLOYED and check-in clears it, so DEPLOYED is refused
        without an open assignment and AVAILABLE with one. An asset out of use
        stays so until a passing inspection is recorded; it can only be retired.
        A row already in the status being written passes: it must stay editable.
        """
        # An update replaces ``meta_data`` whole, so one that leaves the status
        # out would drop it.
        if 'meta_data' not in changes and 'metadata' not in changes:
            return changes
        status = _incoming_status(changes)

        db = context._db
        if db is None or not context.organization_id:
            return changes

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

        if current == OUT_OF_USE:
            if status is None:
                return _with_status(changes, OUT_OF_USE)
            if status != 'RETIRED':
                raise _refusal('equipment_status_out_of_use')
            return changes
        if status == OUT_OF_USE:
            raise _refusal('equipment_status_out_of_use_by_inspection')
        if status not in ('DEPLOYED', 'AVAILABLE'):
            return changes
        if current == 'RETIRED' and await has_open_failure_async(db, org_id, item_id):
            # Coming back from retirement does not make it fit to use.
            return _with_status(changes, OUT_OF_USE)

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
        # The same message as the retire guard in _maintenance_service.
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

    The document executor asks no item interceptor, so the warehouse asks this
    check before any stock moves. It looks at the records the draw will take, not
    only those the lines name: a posting goes by product and shelf in the removal
    order, so another of two identical units may leave.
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

    The executor plans one draw per line, in line order, against what the earlier
    lines left. Planning each line against the untouched shelf would name the
    same first record twice, so each product and shelf is planned whole once and
    every line takes its share from that plan in memory.

    A scrap that names a batch may reach a held batch no ordinary draw touches,
    so that batch gets a plan of its own. ``done_quantity`` is what the posting
    takes; a line without one draws nothing. A line without a product or a shelf
    comes off its own record, which the caller already checks.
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
                # The executor takes goods of any owner on the shelf, so the plan
                # asks at the same scope.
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

    A line naming no batch draws from the whole shelf plan, one naming a batch
    from that batch alone. A scrap may also reach that batch whatever its state,
    a held one no ordinary draw touches included, so it is planned on its own.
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

    Only a line with a product of its own resolves one, from its serial or batch
    number; an outflow never creates a batch.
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

    ``EquipmentAssignment.checkout_location_id`` is ``ON DELETE SET NULL``, so the
    delete would blank the holder of that past checkout in the asset's timeline.
    Such a place is archived instead. Only closed assignments are asked about:
    the core delete guard already refuses a place with an open one, as holding a
    record.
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
