from uuid import UUID

from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db_utils import paginate_async

from ._holder import holder_of_assignment
from ._serial import serial_of
from ._types import HeldAsset, ReturnedAsset
from .models import EquipmentAssignment
from .status_machine import resolve_previous_status


async def held_by_clause(
    db: AsyncSession, org_id: UUID, user_email: str
) -> ColumnElement[bool]:
    """The assignments *user_email* holds, as one condition for every reader.

    A row matches by its own address or by a partner carrying that address.
    "My assets" and an asset's history both ask here, so they agree.
    """
    from app.core.public_api import core_api

    partners = await core_api.partners.list_by_email_async(db, org_id, user_email)
    # Stored addresses may be mixed-case, so compare lowercase.
    by_address = func.lower(EquipmentAssignment.assigned_to_email) == user_email.lower()
    if not partners:
        return by_address
    return or_(
        EquipmentAssignment.assignee_partner_id.in_([p.id for p in partners]),
        by_address,
    )


async def get_my_active_assets(
    db: AsyncSession, org_id: UUID, user_email: str
) -> list[HeldAsset]:
    from app.core.public_api import core_api

    query = (
        select(EquipmentAssignment)
        .where(
            EquipmentAssignment.organization_id == org_id,
            EquipmentAssignment.checked_in_at.is_(None),
            await held_by_clause(db, org_id, user_email),
        )
        .order_by(EquipmentAssignment.checked_out_at.desc())
    )

    result_rows = await db.execute(query)
    assignments = result_rows.scalars().all()

    result: list[HeldAsset] = []
    # A unit created from a model may have no picture of its own, so it borrows
    # the model's. Cached per call: a fleet is usually a few models.
    model_images: dict[str, str | None] = {}

    async def _model_image(model_id: str | None) -> str | None:
        if not model_id:
            return None
        if model_id not in model_images:
            try:
                model = await core_api.product_templates.get_async(
                    db, org_id, UUID(model_id)
                )
            except ValueError:
                model = None
            model_images[model_id] = getattr(model, 'image_url', None)
        return model_images[model_id]

    for a in assignments:
        item = await core_api.items.get_async(db, org_id, a.item_id)
        if not item:
            continue
        eq_meta = (item.meta_data or {}).get('equipment', {})
        holder = holder_of_assignment(a)
        result.append(
            {
                'assignment_id': a.id,
                'item_id': a.item_id,
                'item_name': item.name if item else '',
                'item_barcode': item.barcode if item else None,
                'category_name': item.category.name if item.category else None,
                'category_code': item.category.code if item.category else None,
                'checked_out_at': a.checked_out_at,
                'expected_return_at': a.expected_return_at,
                'checkout_notes': a.checkout_notes,
                'equipment_status': resolve_previous_status(
                    eq_meta.get('equipment_status')
                ),
                'warranty_until': eq_meta.get('warranty_until'),
                'serial_number': serial_of(item),
                'image_url': getattr(item, 'image_url', None),
                'model_image_url': await _model_image(eq_meta.get('model_id')),
                'holder_name': holder.name if holder is not None else None,
                'holder_kind': holder.kind if holder is not None else None,
            }
        )
    return result


async def get_my_assignment_history(
    db: AsyncSession, org_id: UUID, user_email: str, limit: int = 50, offset: int = 0
) -> tuple[list[ReturnedAsset], int]:
    from app.core.public_api import core_api

    query = (
        select(EquipmentAssignment)
        .where(
            EquipmentAssignment.organization_id == org_id,
            EquipmentAssignment.checked_in_at.isnot(None),
            await held_by_clause(db, org_id, user_email),
        )
        .order_by(
            EquipmentAssignment.checked_in_at.desc(), EquipmentAssignment.id.desc()
        )
    )

    assignments, total = await paginate_async(db, query, limit=limit, offset=offset)

    result: list[ReturnedAsset] = []
    for a in assignments:
        # The history also names an asset archived after its return; a live-only
        # read would empty the name.
        item = await core_api.items.get_any_async(db, org_id, a.item_id)
        item_name = item.name if item else ''
        result.append(
            {
                'assignment_id': a.id,
                'item_id': a.item_id,
                'item_name': item_name,
                'checked_out_at': a.checked_out_at,
                'checked_in_at': a.checked_in_at,
                'checkin_condition': a.checkin_condition,
            }
        )
    return result, total
