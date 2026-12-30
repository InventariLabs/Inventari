"""Which checkout an approval was granted for.

A request names the holder and the expected return, so the approver decides
knowing both, and the approval covers a checkout to that holder only. A request
without a holder (from the generic approvals endpoint, or an older record) covers
the next checkout.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import EntityNotFoundError

from ._holder import holder_of_parts
from ._types import CheckoutRequest

#: Where in the request's ``meta_data`` the checkout it asks for is kept.
CHECKOUT_KEY = 'checkout'


async def checkout_request_meta(
    db: AsyncSession,
    org_id: UUID,
    *,
    assigned_to_name: str = '',
    assignee_partner_id: UUID | None = None,
    checkout_location_id: UUID | None = None,
    expected_return_at: datetime | None = None,
) -> dict[str, CheckoutRequest] | None:
    """The ``meta_data`` a checkout request carries, or None when it names nobody.

    ``holder`` is the display name for the approvals card; the ids beside it
    let the checkout be matched without comparing names.
    """
    from app.core.public_api import core_api

    partner_name = None
    if assignee_partner_id is not None:
        partner = await core_api.partners.get_async(db, org_id, assignee_partner_id)
        if partner is None:
            raise EntityNotFoundError('partner')
        partner_name = partner.name
    location_name = None
    if checkout_location_id is not None:
        location = await core_api.locations.get_async(db, org_id, checkout_location_id)
        if location is None:
            raise EntityNotFoundError('storage')
        location_name = location.name
    holder = holder_of_parts(
        partner_name=partner_name,
        assigned_to_name=assigned_to_name,
        checkout_location_name=location_name,
    )
    if holder is None:
        return None
    return {
        CHECKOUT_KEY: {
            'holder': holder.name,
            'holder_kind': holder.kind,
            'assigned_to_name': assigned_to_name.strip() or None,
            'assignee_partner_id': (
                str(assignee_partner_id) if assignee_partner_id else None
            ),
            'checkout_location_id': (
                str(checkout_location_id) if checkout_location_id else None
            ),
            'expected_return_at': (
                expected_return_at.isoformat() if expected_return_at else None
            ),
        }
    }


def _holder_identity(
    *,
    assigned_to_name: str | None,
    assignee_partner_id: UUID | str | None,
    checkout_location_id: UUID | str | None,
) -> tuple[str, str] | None:
    """Who a checkout hands the asset to, in the order of :func:`holder_of_parts`.

    Comparing field by field would accept a checkout to another partner that
    carries the name copied from the request.
    """
    if assignee_partner_id:
        return ('partner', str(assignee_partner_id))
    name = (assigned_to_name or '').strip().casefold()
    if name:
        return ('name', name)
    if checkout_location_id:
        return ('location', str(checkout_location_id))
    return None


def _same_checkout(
    asked: Mapping[str, str | None],
    *,
    assigned_to_name: str | None,
    assignee_partner_id: UUID | None,
    checkout_location_id: UUID | None,
) -> bool:
    """Whether a checkout goes to the holder the request named."""
    wanted = _holder_identity(
        assigned_to_name=asked.get('assigned_to_name'),
        assignee_partner_id=asked.get('assignee_partner_id'),
        checkout_location_id=asked.get('checkout_location_id'),
    )
    given = _holder_identity(
        assigned_to_name=assigned_to_name,
        assignee_partner_id=assignee_partner_id,
        checkout_location_id=checkout_location_id,
    )
    return wanted is not None and wanted == given


async def ensure_approval_covers_checkout(
    db: AsyncSession,
    org_id: UUID,
    item_id: UUID,
    *,
    assigned_to_name: str | None,
    assignee_partner_id: UUID | None = None,
    checkout_location_id: UUID | None = None,
) -> None:
    """Refuse a checkout the live approval was not granted for.

    Call it after the approvals gate and before the approval is spent: it
    reads the newest approved, unused request, which is the one about to be
    spent.
    """
    from app.modules.approvals.approvals_api import approvals_api
    from app.modules.approvals.exceptions import ApprovalRequiredError

    approved = [
        request
        for request in await approvals_api.list_requests(
            db,
            org_id,
            target_type='equipment_checkout',
            status='APPROVED',
            target_id=item_id,
        )
        if request.consumed_at is None
    ]
    if not approved:
        return
    newest = max(approved, key=lambda request: (request.created_at, str(request.id)))
    asked = (newest.meta_data or {}).get(CHECKOUT_KEY)
    if not asked or not asked.get('holder'):
        return
    if not _same_checkout(
        asked,
        assigned_to_name=assigned_to_name,
        assignee_partner_id=assignee_partner_id,
        checkout_location_id=checkout_location_id,
    ):
        raise ApprovalRequiredError.translated(
            'approval_granted_for_another_holder', holder=asked['holder']
        )
