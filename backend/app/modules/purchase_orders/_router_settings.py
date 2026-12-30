"""PO settings REST endpoints (approval config).

Registered before ``register_po_routes``, or ``GET /{po_id}`` captures
``/settings``. Reading needs only ``purchase_orders:read``: whoever works with
orders sees the threshold in the confirm dialog. Writing needs
``purchase_orders:manage`` on top of the router's ``:write``: otherwise a buyer
could lower the control meant to stop their own orders.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.dtos import UserContextDTO
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_org,
    require_permission,
)
from app.core.exceptions import refuse_named_nulls
from app.core.settings_diff import journal_config_change, record_settings

from ._service_settings import (
    UNSET,
    get_or_create_po_settings,
    upsert_po_settings,
)
from .pricelist_service import house_currency_async
from .schemas import POSettingsSchema, POSettingsUpdate


def register_settings_routes(router: APIRouter) -> None:
    @router.get('/settings', response_model=POSettingsSchema)
    async def get_settings(
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> POSettingsSchema:
        settings = await get_or_create_po_settings(db, org_id)
        return POSettingsSchema.model_validate(settings)

    @router.put(
        '/settings',
        response_model=POSettingsSchema,
        dependencies=[require_permission('purchase_orders:manage')],
    )
    async def update_settings(
        data: POSettingsUpdate,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> POSettingsSchema:
        # The threshold is tri-state: absent leaves it, null clears it, a value
        # sets it. approval_required is NOT NULL, so a named null is refused (§2b).
        refuse_named_nulls(data, {'approval_required'})
        sent = data.model_fields_set
        # Copy the before-side before the write: the upsert mutates this same row.
        before = {
            key: value
            for key, value in record_settings(
                await get_or_create_po_settings(db, org_id)
            ).items()
            if key in {'approval_required', 'approval_threshold'}
        }
        settings = await upsert_po_settings(
            db,
            org_id,
            approval_threshold=(
                data.approval_threshold if 'approval_threshold' in sent else UNSET
            ),
            approval_required=data.approval_required,
        )
        # Whether orders need approval is journaled on every change.
        await journal_config_change(
            db,
            org_id,
            current_user.id,
            module='purchase_orders',
            subject='settings',
            keys={'approval_required', 'approval_threshold'},
            before=before,
            after=settings,
            currency=await house_currency_async(db, org_id),
            money_keys=frozenset({'approval_threshold'}),
        )
        return POSettingsSchema.model_validate(settings)
