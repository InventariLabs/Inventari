from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    CUSTOMER_ROLE_TYPES,
    SUPPLIER_ROLE_TYPES,
    PartnerDTO,
)
from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api

from . import document_types as dt
from .schemas import DocumentCreate


async def validate_location_async(
    db: AsyncSession,
    org_id: UUID,
    location_id: UUID,
    *,
    internal_only: bool = False,
    active_only: bool = False,
) -> None:
    """Confirm a location exists in this organization, optionally that it is a real
    shelf and not archived.

    ``internal_only`` refuses the virtual counterparts (consumed, inventory loss,
    production); ``active_only`` refuses archived locations. Every destination named for
    receipt goods (line target, putaway rule) is checked here. A foreign id answers
    exactly as a missing one.
    """
    loc = await core_api.locations.get_async(db, org_id, location_id)
    if not loc:
        raise ServiceRejectionError('storage_not_found')
    if internal_only and loc.usage != 'internal':
        raise ServiceRejectionError('location_not_internal', name=loc.name)
    if active_only and (loc.settings or {}).get('archived') is True:
        raise ServiceRejectionError('location_archived', name=loc.name)


async def validate_locations_async(
    db: AsyncSession,
    org_id: UUID,
    doc_type: str,
    source_id: UUID | None,
    target_id: UUID | None,
) -> None:
    if dt.requires_target(doc_type):
        if not target_id:
            raise ServiceRejectionError('document_type_requires_target_location')
        await validate_location_async(db, org_id, target_id)
    elif target_id:
        await validate_location_async(db, org_id, target_id)

    if dt.requires_source(doc_type):
        if not source_id:
            raise ServiceRejectionError('document_type_requires_source_location')
        await validate_location_async(db, org_id, source_id)
    elif source_id:
        await validate_location_async(db, org_id, source_id)


# Partner roles each document type accepts; other types are unrestricted (internal moves
# carry no partner). Kept in sync with the UI's dropdown filters; the role sets are in
# app/schemas/partner.py.
#
# The OUT asymmetry is intentional: the dropdown offers CUSTOMER_ROLE_TYPES, but the
# backend also accepts everyone goods are received from, so that a return to them
# (document_return_service copies the partner) can still be saved.
PARTNER_TYPES_BY_DOC_TYPE = {
    # A customer returning goods is received on a receipt that names the customer.
    'IN': SUPPLIER_ROLE_TYPES | CUSTOMER_ROLE_TYPES,
    'OUT': CUSTOMER_ROLE_TYPES | SUPPLIER_ROLE_TYPES,
}

#: What the refusal says for each restricted type — the roles in words.
_PARTNER_ROLE_REFUSALS = {
    'IN': 'document_partner_must_be_supplier_or_manufacturer',
    'OUT': 'document_partner_must_be_customer_or_supplier',
}


def partner_role_sentence_key(base_key: str, partner_type: str | None) -> str:
    """The sentence naming *partner_type*'s role, or *base_key* when it is unclear.

    The partner's type tells the role, not the document's direction (returns go both
    ways); ``BOTH`` gets the generic word.
    """
    if partner_type in CUSTOMER_ROLE_TYPES and partner_type not in SUPPLIER_ROLE_TYPES:
        return f'{base_key}_customer'
    if partner_type in SUPPLIER_ROLE_TYPES and partner_type not in CUSTOMER_ROLE_TYPES:
        return f'{base_key}_supplier'
    return base_key


async def validate_partner_async(
    db: AsyncSession, org_id: UUID, partner_id: UUID, doc_type: str | None = None
) -> PartnerDTO | None:
    """Refuse a partner this document type does not accept, and hand it back.

    The create path writes the returned partner's name beside its id in the journal.
    """
    partner = await core_api.partners.get_async(db, org_id, partner_id)
    if not partner:
        raise ServiceRejectionError('partner_not_found')
    allowed = PARTNER_TYPES_BY_DOC_TYPE.get(doc_type or '')
    if allowed and partner.type not in allowed:
        raise ServiceRejectionError(_PARTNER_ROLE_REFUSALS[doc_type or ''])
    return partner


async def validate_lines_async(
    db: AsyncSession, org_id: UUID, data: DocumentCreate
) -> None:
    await validate_lines_data_async(db, org_id, data.lines, data.type)


async def validate_lines_data_async(
    db: AsyncSession,
    org_id: UUID,
    lines: list[Any],
    doc_type: str,
) -> None:
    for line in lines:
        if line.item_id:
            item = await core_api.items.get_async(db, org_id, line.item_id)
            if not item:
                raise ServiceRejectionError('item_not_found')
        if line.product_template_id:
            tpl = await core_api.product_templates.get_async(
                db, org_id, line.product_template_id
            )
            if not tpl:
                raise ServiceRejectionError('product_template_not_found')
        # Existence only: a draft edit sends its stored shelves back, and one of
        # them may have been archived since.
        if line.target_location_id:
            await validate_location_async(db, org_id, line.target_location_id)


async def validate_unit_prices_async(
    db: AsyncSession,
    org_id: UUID,
    lines: list[Any],
    doc_type: str,
) -> None:
    """When the profile requires it, demand a positive unit price on every line of
    documents that show one.

    Types with no price field (``document_types.carries_value``) are exempt. Called from
    create/update only when ``profile.require_unit_price`` is on.
    """
    if not dt.carries_value(doc_type):
        return

    from .document_profile_service import get_profile

    profile = await get_profile(db, org_id)
    if profile is None or not profile.require_unit_price:
        return
    missing = [
        idx + 1
        for idx, line in enumerate(lines)
        if getattr(line, 'unit_price', None) is None
    ]
    if missing:
        numbers = ', '.join(str(n) for n in missing[:5])
        raise ServiceRejectionError('document_unit_price_required', lines=numbers)
