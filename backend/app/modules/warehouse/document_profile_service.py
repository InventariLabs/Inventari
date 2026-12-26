"""Document profile presets, reads and the country's legal answers.

A preset gives the shape (numbering, type labels, line fields, print template, value
tracking); the country gives the law (tax rate, whether a partner tax id is expected,
``country_tax_rules``). The profile row holds an entry only when somebody made one;
``None`` defers to the organization, as ``default_currency`` does. On warehouse
documents that default only warns; an invoice keeps it strict.
"""

from decimal import Decimal
from typing import Any, Literal, cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from app.core.async_utils import await_if_awaitable
from app.core.exceptions import EntityNotFoundError, ServiceRejectionError
from app.core.public_api import core_api

from .country_tax_rules import country_requires_partner_tax_id, get_country_rule
from .document_validation_service import validate_location_async
from .models import DocumentProfile, TaxHandling
from .models.profile import DEFAULT_NUMBER_PADDING, DEFAULT_NUMBERING_FORMAT
from .schemas import DocumentProfileUpdate

PRESETS: dict[str, dict[str, Any]] = {
    'Simple': {
        'value_tracking_enabled': False,
        'tax_handling': TaxHandling.NONE.value,
        'default_tax_rate': None,
        'require_partner_tax_id': None,
        'numbering_format': DEFAULT_NUMBERING_FORMAT,
        'number_padding': DEFAULT_NUMBER_PADDING,
        'type_labels': None,
        'default_unit': 'pcs',
        'visible_line_fields': [],
        'print_template': 'auto',
        'default_currency': None,
    },
    'PL Magazyn': {
        'value_tracking_enabled': True,
        'tax_handling': TaxHandling.PER_LINE_RATE.value,
        # No pinned rate, like the currency below: a preset is a way of working, not a
        # country, and a rate enters the arithmetic.
        'default_tax_rate': None,
        'require_partner_tax_id': None,
        'numbering_format': '{TYPE_LABEL}/{YEAR}/{MONTH}/{SEQ:04d}',
        'number_padding': 4,
        'type_labels': {
            'IN': 'PZ',
            'OUT': 'WZ',
            'INT': 'MM',
            'INTERNAL_IN': 'PW',
            'INTERNAL_OUT': 'RW',
            'CORRECTION': 'KOR',
            # The offered types share one shape: the Polish paperwork code, shown in
            # brackets in the label and written by the numbering prefix.
            'SCRAP': 'ZL',
            # A customer order (the sales module), as Polish trade software
            # names it: zamówienie klienta.
            'SO': 'ZK',
        },
        'default_unit': 'pcs',
        'visible_line_fields': ['batch_number', 'expiry_date'],
        'print_template': 'pl_pz',
        # no pinned currency: regional presets leave the organization currency
        # alone.
        'default_currency': None,
    },
    'UK Warehouse': {
        'value_tracking_enabled': False,
        'tax_handling': TaxHandling.NONE.value,
        'default_tax_rate': None,
        'require_partner_tax_id': None,
        'numbering_format': '{TYPE_LABEL}/{YEAR}/{SEQ:04d}',
        'number_padding': 4,
        'type_labels': {
            'IN': 'GRN',
            'OUT': 'DN',
            'INT': 'ST',
            'INTERNAL_IN': 'IPR',
            'INTERNAL_OUT': 'IC',
            'CORRECTION': 'CORR',
        },
        'default_unit': 'pcs',
        'visible_line_fields': [],
        'print_template': 'auto',
        # see the PL Magazyn note — the organization currency wins.
        'default_currency': None,
    },
    # The national presets differ on purpose. A Polish PZ/WZ is a book-keeping record,
    # so ``PL Magazyn`` tracks values and per-line VAT. A goods-received note or
    # Lieferschein carries no amount or tax, so ``UK Warehouse`` and ``DE Lager`` do
    # not, and ``DE Lager`` asks no partner tax id (USt-IdNr. is an invoice matter); a
    # profile can turn the check on (``country_tax_rules``).
    'DE Lager': {
        'value_tracking_enabled': False,
        'tax_handling': TaxHandling.NONE.value,
        'default_tax_rate': None,
        'require_partner_tax_id': None,
        'numbering_format': '{TYPE_LABEL}/{YEAR}/{SEQ:04d}',
        'number_padding': 4,
        'type_labels': {
            'IN': 'WE',
            'OUT': 'WA',
            'INT': 'UML',
            'INTERNAL_IN': 'IE',
            'INTERNAL_OUT': 'IV',
            'CORRECTION': 'KORR',
        },
        'default_unit': 'pcs',
        'visible_line_fields': ['batch_number'],
        'print_template': 'auto',
        'default_currency': None,
    },
    # France and Spain carry the local paperwork vocabulary and no law: rate and tax-id
    # requirement are the country's (``country_tax_rules``). The ``auto`` layout writes
    # them in the print language.
    'FR Entrepôt': {
        'value_tracking_enabled': False,
        'tax_handling': TaxHandling.NONE.value,
        'default_tax_rate': None,
        'require_partner_tax_id': None,
        'numbering_format': '{TYPE_LABEL}/{YEAR}/{SEQ:04d}',
        'number_padding': 4,
        'type_labels': {
            'IN': 'BR',
            'OUT': 'BL',
            'INT': 'BT',
            'INTERNAL_IN': 'ERI',
            'INTERNAL_OUT': 'SCI',
            'CORRECTION': 'COR',
        },
        'default_unit': 'pcs',
        'visible_line_fields': ['batch_number', 'expiry_date'],
        'print_template': 'auto',
        'default_currency': None,
    },
    'ES Almacén': {
        'value_tracking_enabled': False,
        'tax_handling': TaxHandling.NONE.value,
        'default_tax_rate': None,
        'require_partner_tax_id': None,
        'numbering_format': '{TYPE_LABEL}/{YEAR}/{SEQ:04d}',
        'number_padding': 4,
        'type_labels': {
            'IN': 'AE',
            'OUT': 'AS',
            'INT': 'TR',
            'INTERNAL_IN': 'EI',
            'INTERNAL_OUT': 'SI',
            'CORRECTION': 'COR',
        },
        'default_unit': 'pcs',
        'visible_line_fields': ['batch_number', 'expiry_date'],
        'print_template': 'auto',
        'default_currency': None,
    },
    'Full Value': {
        'value_tracking_enabled': True,
        'tax_handling': TaxHandling.SIMPLE_RATE.value,
        # No pinned rate: this preset ships with the equipment_wms profile, not a
        # country, so a rate would apply silently everywhere. An untaxed document is
        # worth its net.
        'default_tax_rate': None,
        'require_partner_tax_id': None,
        'numbering_format': '{TYPE}/{YEAR}/{SEQ:03d}',
        'number_padding': 3,
        'type_labels': None,
        'default_unit': 'pcs',
        'visible_line_fields': [],
        'print_template': 'auto',
        'default_currency': None,
    },
}


async def get_profile(
    db: AsyncSession | Session, org_id: UUID
) -> DocumentProfile | None:
    result = await await_if_awaitable(
        db.execute(
            select(DocumentProfile).where(DocumentProfile.organization_id == org_id)
        )
    )
    return cast(DocumentProfile | None, result.scalars().first())


async def create_default_profile(
    db: AsyncSession | Session, org_id: UUID
) -> DocumentProfile:
    """Give the organization the Simple profile, unless somebody just did.

    Two first postings can both find no profile; ``ON CONFLICT DO NOTHING`` waits for
    the other's row instead of failing on ``uq_document_profile_org``, and the read
    returns whichever stands.
    """
    await await_if_awaitable(
        db.execute(
            pg_insert(DocumentProfile)
            .values(organization_id=org_id, name='Simple', **PRESETS['Simple'])
            .on_conflict_do_nothing(constraint='uq_document_profile_org')
        )
    )
    profile = await get_profile(db, org_id)
    if profile is None:
        raise RuntimeError(f'document profile of {org_id} vanished after its insert')
    return profile


async def get_or_create_profile(
    db: AsyncSession | Session, org_id: UUID
) -> DocumentProfile:
    profile = await get_profile(db, org_id)
    if not profile:
        profile = await create_default_profile(db, org_id)
    return profile


async def name_quarantine_shelf(
    db: AsyncSession | Session, org_id: UUID, location_id: UUID
) -> DocumentProfile:
    """Take *location_id* as the profile's quarantine shelf, if it names none.

    Onboarding passes the seeded ``QUARANTINE_LOCATION_CODE`` shelf, so a fresh
    organization can finish a receipt with a damaged unit without opening document
    settings; without a shelf, completion is refused. A shelf already named stays. The
    caller owns the transaction.
    """
    profile = await get_or_create_profile(db, org_id)
    if profile.quarantine_location_id is None:
        profile.quarantine_location_id = location_id
    return profile


async def resolve_document_currency(
    db: AsyncSession, org_id: UUID, profile: DocumentProfile
) -> str | None:
    """The currency the organization's documents use.

    The profile's ``default_currency`` is only an explicit override; empty, the
    organization's currency applies.
    """
    if profile.default_currency:
        return profile.default_currency
    org = await core_api.organizations.get_async(db, org_id)
    return org.currency if org else None


async def resolve_document_tax_rate(
    db: AsyncSession, org_id: UUID, profile: DocumentProfile
) -> Decimal | None:
    """The rate the organization's documents apply.

    The profile's ``default_tax_rate`` is only an explicit override; empty, the
    country's standard rate applies. A country with no row leaves it empty: an untaxed
    document is worth its net.
    """
    if profile.default_tax_rate is not None:
        return profile.default_tax_rate
    return await country_tax_rate_async(db, org_id)


async def country_tax_rate_async(db: AsyncSession, org_id: UUID) -> Decimal | None:
    """The standard rate of the organization's country, when one is known."""
    org = await core_api.organizations.get_async(db, org_id)
    rule = get_country_rule(org.country if org else None)
    return rule.default_tax_rate if rule else None


#: How a warehouse document treats a partner with no tax id: ``required`` refuses
#: confirmation, ``warn`` allows it and marks the document, ``none`` is silent.
PartnerTaxIdPolicy = Literal['required', 'warn', 'none']


async def resolve_partner_tax_id_policy(
    db: AsyncSession, org_id: UUID, profile: DocumentProfile
) -> PartnerTaxIdPolicy:
    """How the organization's warehouse documents treat a missing partner tax id.

    An explicit profile entry decides: True refuses, False asks nothing. With none, the
    country answers, and its default is a warning. Invoices use the strict
    ``resolve_partner_tax_id_required``.
    """
    if profile.require_partner_tax_id is not None:
        return 'required' if profile.require_partner_tax_id else 'none'
    org = await core_api.organizations.get_async(db, org_id)
    return (
        'warn'
        if country_requires_partner_tax_id(org.country if org else None)
        else 'none'
    )


async def partner_tax_id_warns_async(
    db: AsyncSession,
    org_id: UUID,
    partner_id: UUID | None,
    profile: DocumentProfile | None = None,
) -> bool:
    """Whether a warehouse document naming *partner_id* should show a warning.

    True only when the country's default asks for the number and the partner is a
    business without one; an explicit profile entry never warns, and a private person is
    never asked.
    """
    if partner_id is None:
        return False
    if profile is None:
        profile = await get_or_create_profile(db, org_id)
    if await resolve_partner_tax_id_policy(db, org_id, profile) != 'warn':
        return False
    partner = await core_api.partners.get_async(db, org_id, partner_id)
    return partner is not None and not partner.tax_id and not partner.is_consumer


async def resolve_partner_tax_id_required(
    db: AsyncSession, org_id: UUID, profile: DocumentProfile
) -> bool:
    """Whether an invoice depends on a partner's tax id.

    The profile field is tri-state: True or False wins over the country, ``None`` lets
    the country answer, and a country with no row (or no country) requires nothing.
    Warehouse documents only warn on the country default
    (``resolve_partner_tax_id_policy``).
    """
    if profile.require_partner_tax_id is not None:
        return profile.require_partner_tax_id
    org = await core_api.organizations.get_async(db, org_id)
    return country_requires_partner_tax_id(org.country if org else None)


async def apply_preset(
    db: AsyncSession | Session, org_id: UUID, preset_name: str
) -> DocumentProfile:
    if preset_name not in PRESETS:
        raise ServiceRejectionError(
            'document_preset_unknown',
            name=preset_name,
            available=', '.join(PRESETS),
        )

    profile = await get_profile(db, org_id)
    if not profile:
        profile = DocumentProfile(organization_id=org_id)
        db.add(profile)

    preset = PRESETS[preset_name]
    profile.name = preset_name
    profile.value_tracking_enabled = preset['value_tracking_enabled']
    profile.tax_handling = preset['tax_handling']
    profile.default_tax_rate = preset['default_tax_rate']
    profile.require_partner_tax_id = preset['require_partner_tax_id']
    profile.numbering_format = preset['numbering_format']
    profile.number_padding = preset.get('number_padding', DEFAULT_NUMBER_PADDING)
    profile.type_labels = preset['type_labels']
    profile.default_unit = preset['default_unit']
    profile.visible_line_fields = preset['visible_line_fields']
    profile.print_template = preset['print_template']
    profile.default_currency = preset.get('default_currency')

    await await_if_awaitable(db.flush())
    await await_if_awaitable(db.refresh(profile))
    return profile


async def apply_country_preset(
    db: AsyncSession | Session, org_id: UUID, country: str | None
) -> DocumentProfile | None:
    """Apply the preset of the organization's country, keeping the profile's choice of
    value tracking and tax handling.

    Onboarding adds the country's paperwork (names, numbering, layout) on top of the
    product profile's working style. Several country presets would switch value tracking
    off and set their own tax mode, so the stored values are carried over (value
    tracking off when nothing is stored). Returns ``None`` when the country has no
    preset.
    """
    rule = get_country_rule(country)
    if rule is None or rule.document_preset is None:
        return None
    existing = await get_profile(db, org_id)
    # `existing` is the row apply_preset overwrites, so read it first.
    kept = (
        (
            existing.value_tracking_enabled,
            existing.tax_handling,
            existing.default_tax_rate,
        )
        if existing
        else None
    )
    profile = await apply_preset(db, org_id, rule.document_preset)
    if kept:
        (
            profile.value_tracking_enabled,
            profile.tax_handling,
            profile.default_tax_rate,
        ) = kept
    else:
        profile.value_tracking_enabled = False
    return profile


_PRESETTABLE_FIELDS = {
    'name',
    'value_tracking_enabled',
    'tax_handling',
    'default_tax_rate',
    'require_partner_tax_id',
    'require_unit_price',
    'confirm_shelf_by_scan',
    'numbering_format',
    'number_padding',
    'type_labels',
    'default_unit',
    'visible_line_fields',
    'print_template',
    'default_template_id',
    'default_currency',
    'quarantine_location_id',
    'approval_threshold',
    'approval_required_for_types',
    'pick_order_strategy',
    'tracking_url_templates',
}


async def update_profile(
    db: AsyncSession,
    org_id: UUID,
    data: DocumentProfileUpdate,
) -> DocumentProfile:
    profile = await get_or_create_profile(db, org_id)

    provided_fields = data.model_fields_set & _PRESETTABLE_FIELDS

    # The shelf is a place goods will be booked onto, so it has to be one:
    # the same question every other destination a person names is asked.
    if data.quarantine_location_id is not None:
        await validate_location_async(
            db,
            org_id,
            data.quarantine_location_id,
            internal_only=True,
            active_only=True,
        )
    if (
        data.default_template_id is not None
        and await core_api.templates.get_async(
            db, org_id, data.default_template_id, module='warehouse'
        )
        is None
    ):
        raise EntityNotFoundError('template')

    for field in provided_fields:
        setattr(profile, field, getattr(data, field))

    await await_if_awaitable(db.flush())
    await await_if_awaitable(db.refresh(profile))
    return profile
