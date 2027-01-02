import uuid
from datetime import UTC, datetime, tzinfo
from typing import Any, cast

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserDTO
from app.core.datetimes import format_date_for, format_datetime_for
from app.core.db_utils import get_org_owned_or_404_async
from app.core.logging import get_logger
from app.core.print_page_size import resolve_page_size_async
from app.core.public_api import core_api
from app.core.template_schemas import PlaceholderInfo
from app.i18n import Language

from ._protocol_templates import (
    AVAILABLE_PLACEHOLDERS,
)
from ._protocol_templates import (
    DEFAULT_CHECKIN_TEMPLATE as _DEFAULT_CHECKIN_TEMPLATE,
)
from ._protocol_templates import (
    DEFAULT_CHECKOUT_TEMPLATE as _DEFAULT_CHECKOUT_TEMPLATE,
)
from ._protocol_templates import (
    LABELS as _LABELS,
)
from ._serial import serial_of
from .models import EquipmentAssignment

logger = get_logger(__name__)


def _on_org_clock(value: datetime | None, org_timezone: tzinfo) -> datetime | None:
    """A stored UTC instant on the organization's wall clock.

    A signed document prints it beside the organization's own day. A naive
    value is read as UTC.
    """
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(org_timezone)


async def _operator_async(
    db: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID | None, lang: str
) -> tuple[str, str]:
    """The name and address of whoever handed the asset over or took it back.

    An assistant's address is a placeholder, so the document never prints it.
    """
    operator: UserDTO | None = (
        await core_api.users.get_by_id_in_org_async(db, user_id, org_id)
        if user_id
        else None
    )
    if operator is None:
        return '—', ''
    if operator.is_assistant:
        labels = _LABELS.get(lang, _LABELS['en'])
        return operator.full_name or labels['assistant'], ''
    return operator.full_name or operator.email, operator.email


async def _build_context_async(
    db: AsyncSession,
    assignment: EquipmentAssignment,
    lang: str = 'en',
) -> dict[str, object]:
    item = await core_api.items.get_any_async(
        db, assignment.organization_id, assignment.item_id
    )
    org_name = await core_api.organizations.get_name_async(
        db, assignment.organization_id
    )
    organization = await core_api.organizations.get_async(
        db, assignment.organization_id
    )
    country = organization.country if organization else None
    org_timezone = await core_api.organizations.timezone_async(
        db, assignment.organization_id
    )
    issued_by_name, issued_by_email = await _operator_async(
        db, assignment.organization_id, assignment.checked_out_by, lang
    )
    received_by_name, received_by_email = await _operator_async(
        db, assignment.organization_id, assignment.checked_in_by, lang
    )

    meta: dict[str, Any] = {}
    if item and item.meta_data and isinstance(item.meta_data, dict):
        meta = item.meta_data.get('equipment', {})
        if not isinstance(meta, dict):
            meta = {}

    doc_number = f'EQ-{assignment.created_at.strftime("%Y%m%d")}-{str(assignment.id)[:8].upper()}'

    # The signed document writes its dates the way the worker's language does
    # (app/core/datetimes.py); the number above is an identifier and stays
    # canonical. An import records the maker only in the brand, so the brand
    # stands in, as on the asset's card.
    manufacturer = str(meta.get('manufacturer') or (item and item.brand) or '')
    model = str(meta.get('model', ''))
    # Joined before the "—" marker, so a missing manufacturer never prints as
    # "— Latitude 5540".
    manufacturer_model = ' '.join(part for part in (manufacturer, model) if part)

    # Stored as the end of its day on the organization's clock; read in UTC it
    # would print the next day west of UTC.
    return_day = _on_org_clock(assignment.expected_return_at, org_timezone)

    return {
        'item_name': item.name if item else '—',
        'item_barcode': item.barcode or '—' if item else '—',
        'category_name': item.category.name if item and item.category else '—',
        'serial_number': (serial_of(item) if item else None) or '—',
        'asset_tag': str(meta.get('asset_tag', '')) or '—',
        'manufacturer': manufacturer or '—',
        'model': model or '—',
        'manufacturer_model': manufacturer_model or '—',
        # Empty for a person checkout; the template's one condition for the
        # number of signatures.
        'checkout_location_name': (
            assignment.checkout_location.name if assignment.checkout_location else ''
        ),
        # The category's custom fields as a plain dict, never the ORM object, so
        # the sandboxed template reaches only data the category defined.
        'custom': dict(meta),
        'assigned_to_name': assignment.assigned_to_name,
        'assigned_to_email': assignment.assigned_to_email or '',
        'checked_out_at': format_datetime_for(
            lang,
            _on_org_clock(assignment.checked_out_at, org_timezone),
            country=country,
        ),
        'checked_in_at': format_datetime_for(
            lang,
            _on_org_clock(assignment.checked_in_at, org_timezone),
            country=country,
        ),
        'expected_return_at': format_date_for(lang, return_day, country=country),
        'checkout_notes': assignment.checkout_notes or '',
        'checkin_notes': assignment.checkin_notes or '',
        'checkin_condition': assignment.checkin_condition or '',
        'issued_by_name': issued_by_name,
        'issued_by_email': issued_by_email,
        'received_by_name': received_by_name,
        'received_by_email': received_by_email,
        'organization_name': org_name or '—',
        'document_date': format_date_for(
            lang, datetime.now(org_timezone), country=country
        ),
        'document_number': doc_number,
    }


async def protocol_placeholders_async(
    db: AsyncSession, org_id: uuid.UUID
) -> list[PlaceholderInfo]:
    """The static catalogue plus the custom fields of this org's equipment categories.

    They reach the document as ``{{custom.<key>}}``. System fields are skipped:
    each already has its named placeholder.
    """
    categories = await core_api.categories.list_async(db, org_id)

    # key -> (label, names of the categories carrying it); the first label wins.
    fields: dict[str, tuple[str, list[str]]] = {}
    for category in categories:
        if category.context_tag != 'equipment':
            continue
        for definition in category.field_definitions or []:
            if not isinstance(definition, dict) or definition.get('is_system'):
                continue
            key = definition.get('key')
            if not key:
                continue
            label, sources = fields.setdefault(
                key, (str(definition.get('label') or key), [])
            )
            sources.append(category.name)

    entries = [
        PlaceholderInfo(
            key=f'{{{{custom.{key}}}}}',
            description=f'{label} — custom field of {", ".join(sources)}',
            custom_field_label=label,
            custom_field_categories=sources,
        )
        for key, (label, sources) in fields.items()
    ]
    return [
        *(
            PlaceholderInfo(key=p['key'], description=p['description'])
            for p in AVAILABLE_PLACEHOLDERS
        ),
        *entries,
    ]


async def render_protocol_html(
    db: AsyncSession,
    org_id: uuid.UUID,
    assignment_id: uuid.UUID,
    template_id: uuid.UUID | None = None,
    lang: str = 'en',
) -> str:
    assignment = await get_org_owned_or_404_async(
        db,
        EquipmentAssignment,
        assignment_id,
        org_id,
        resource='assignment',
        lang=cast(Language, lang),
    )

    doc_type = 'CHECKIN' if assignment.checked_in_at else 'CHECKOUT'
    built_in = (
        _DEFAULT_CHECKIN_TEMPLATE
        if assignment.checked_in_at
        else _DEFAULT_CHECKOUT_TEMPLATE
    )
    template_html: str | None = None
    stored = None
    if template_id:
        stored = await core_api.templates.get_async(
            db, org_id, template_id, module='equipment'
        )
        template_html = stored.body_html if stored else None
    if not template_html:
        stored = await core_api.templates.get_default_async(
            db, org_id, module='equipment', document_type=doc_type
        )
        template_html = stored.body_html if stored else None
    if not template_html:
        stored = None
        template_html = built_in

    context = await _build_context_async(db, assignment, lang)
    context['L'] = _LABELS.get(lang, _LABELS['en'])
    # ``render_html`` also cleans the output with nh3: the sandbox stops template
    # injection, not markup the template's author wrote on purpose.
    if stored is None:
        return core_api.pdf.render_html(template_html, context)
    try:
        return core_api.pdf.render_html(template_html, context)
    except Exception:
        # A stored layout that does not parse or render must not fail the request.
        logger.warning(
            'The stored %s protocol layout %s does not render; printing the built-in one',
            doc_type,
            stored.id,
            exc_info=True,
        )
        return core_api.pdf.render_html(built_in, context)


async def render_protocol_pdf_async(
    db: AsyncSession,
    org_id: uuid.UUID,
    assignment_id: uuid.UUID,
    template_id: uuid.UUID | None = None,
    lang: str = 'en',
) -> bytes:
    from app.core.async_utils import run_sync_in_thread

    html = await render_protocol_html(db, org_id, assignment_id, template_id, lang=lang)
    # Applied to the rendered body, so it overrides a page size set in a saved
    # template.
    page_size = await resolve_page_size_async(db, org_id)
    return await run_sync_in_thread(lambda: _render_pdf_sync(html, page_size))


def _render_pdf_sync(html: str, page_size: str) -> bytes:
    from app.core.print_page_size import apply_page_size

    return core_api.pdf.render_pdf(apply_page_size(html, page_size))
