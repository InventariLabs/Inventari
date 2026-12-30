"""The rental agreement: its terms, what it says, and the client's confirmation."""

from __future__ import annotations

import re
from dataclasses import asdict
from datetime import UTC, datetime
from decimal import Decimal
from html import unescape
from uuid import UUID

import nh3
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.module_sdk import ServiceRejectionError, get_current_lang
from app.core.public_api import core_api
from app.modules.equipment.equipment_api import EquipmentAssetDTO

from ._charges import figures, line_name
from .models import RentalBooking, RentalCharge, RentalTerms
from .schemas_charges import RentalTermsSchema

#: What the editor writes; everything else a paste brings along is dropped.
_TERM_TAGS = {'h3', 'p', 'br', 'strong', 'b', 'em', 'i', 'ul', 'ol', 'li', 'div'}

_SAMPLE_TERMS: dict[str, tuple[str, str, str]] = {
    'en': (
        'The hirer returns the equipment on time, clean and complete.',
        'The hirer reports damage or a missing part at once. The cost of repair may '
        'be taken from the deposit.',
        'The hirer does not pass the equipment on without our consent.',
    ),
    'pl': (
        'Najemca zwraca sprzęt w podanym terminie, czysty i kompletny.',
        'Uszkodzenie lub brak najemca zgłasza od razu. Koszt naprawy może zostać '
        'potrącony z kaucji.',
        'Najemca nie przekazuje sprzętu innym osobom bez zgody wynajmującego.',
    ),
    'de': (
        'Der Mieter gibt die Geräte pünktlich, sauber und vollständig zurück.',
        'Schäden oder fehlende Teile meldet der Mieter sofort. Die Reparaturkosten '
        'können von der Kaution abgezogen werden.',
        'Der Mieter gibt die Geräte nicht ohne Zustimmung des Vermieters weiter.',
    ),
    'fr': (
        'Le locataire rend le matériel à la date prévue, propre et complet.',
        'Le locataire signale immédiatement tout dommage ou élément manquant. Le '
        'coût de la réparation peut être retenu sur la caution.',
        "Le locataire ne confie pas le matériel à d'autres personnes sans l'accord "
        'du loueur.',
    ),
    'es': (
        'El arrendatario devuelve el equipo en el plazo, limpio y completo.',
        'El arrendatario comunica de inmediato cualquier daño o falta. El coste de '
        'la reparación puede descontarse de la fianza.',
        'El arrendatario no cede el equipo a terceros sin permiso del arrendador.',
    ),
    'pt': (
        'O locatário devolve o equipamento no prazo, limpo e completo.',
        'O locatário comunica de imediato qualquer dano ou falta. O custo da '
        'reparação pode ser descontado da caução.',
        'O locatário não cede o equipamento a terceiros sem autorização do locador.',
    ),
}


def clean_terms(body: str) -> str:
    """Terms as they are stored: cleaned HTML, ``''`` where nothing is written."""
    # The second pass also cleans what the first spares as a template tag.
    cleaned = core_api.pdf.sanitize_html(body)
    cleaned = nh3.clean(cleaned, tags=_TERM_TAGS, attributes={}).strip()
    text = re.sub(r'<[^>]*>|&nbsp;', '', cleaned)
    return cleaned if text.strip() else ''


def _plain(body: str | None) -> str | None:
    """The words without the marks, one paragraph or point a line, for the history."""
    if body is None:
        return None
    lines = re.sub(r'(?:</(?:h3|p|li|div)>)+|<br ?/?>', '\\g<0>\n', body)
    return unescape(nh3.clean(lines, tags=set())).strip()


def sample_terms(lang: str) -> str:
    points = _SAMPLE_TERMS.get(lang, _SAMPLE_TERMS['en'])
    return '<ol>' + ''.join(f'<li>{point}</li>' for point in points) + '</ol>'


async def get_terms(db: AsyncSession, org_id: UUID, lang: str) -> RentalTermsSchema:
    stored = await db.scalar(
        select(RentalTerms.body).where(RentalTerms.organization_id == org_id)
    )
    if stored is None:
        return RentalTermsSchema(body=sample_terms(lang), is_sample=True)
    return RentalTermsSchema(body=stored)


async def set_terms(
    db: AsyncSession, org_id: UUID, body: str, user_id: UUID
) -> RentalTermsSchema:
    cleaned = clean_terms(body)
    terms = await db.get(RentalTerms, org_id, with_for_update=True)
    before = terms.body if terms is not None else None
    if terms is None:
        db.add(RentalTerms(organization_id=org_id, body=cleaned))
    else:
        terms.body = cleaned
    await db.flush()
    if before != cleaned:
        await core_api.audit_log.log_action_async(
            db,
            organization_id=org_id,
            user_id=user_id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.RENTAL_TERMS,
            target_id=org_id,
            snapshot={
                'name': None,
                'before': {'body': _plain(before)},
                'after': {'body': _plain(cleaned)},
            },
        )
    return RentalTermsSchema(body=cleaned)


async def _borrower(db: AsyncSession, booking: RentalBooking) -> dict[str, str | None]:
    """The client as the agreement names them; a missing field stays ``None``."""
    borrower: dict[str, str | None] = {
        'name': booking.borrower_name,
        'address': None,
        'phone': None,
        'tax_id': None,
    }
    if booking.borrower_partner_id is None:
        return borrower
    partner = await core_api.partners.get_async(
        db, booking.organization_id, booking.borrower_partner_id
    )
    if partner is None:
        return borrower
    address = partner.address or {}
    town = ' '.join(
        part for part in (address.get('postal_code'), address.get('city')) if part
    )
    borrower['address'] = (
        ', '.join(part for part in (address.get('street'), town) if part) or None
    )
    borrower['phone'] = partner.phone or None
    if not partner.is_consumer:
        borrower['tax_id'] = partner.tax_id or None
    return borrower


async def content_now(
    db: AsyncSession,
    booking: RentalBooking,
    charge: RentalCharge,
    assets: dict[UUID, EquipmentAssetDTO],
    lang: str | None = None,
) -> dict:
    """What the agreement says today, in a form that can be kept."""
    lang = lang or get_current_lang()
    tz = await core_api.organizations.timezone_async(db, booking.organization_id)
    now = figures(charge, booking, assets, tz)
    terms = await get_terms(db, booking.organization_id, lang)
    return {
        'starts_at': booking.starts_at.isoformat(),
        'ends_at': booking.ends_at.isoformat(),
        'days': now.days,
        'currency': charge.currency,
        'lines': [
            {
                'name': line_name(line.line, assets),
                'quantity': line.line.quantity,
                'counted': asdict(line.quote.counted),
                'amount': None if line.amount is None else str(line.amount),
                'late_fee': (
                    None if not line.prices.late_fee else str(line.prices.late_fee)
                ),
            }
            for line in now.lines
        ],
        'computed_total': str(now.computed_total),
        'total': str(now.total),
        'deposit': str(now.deposit),
        'terms': terms.body,
        'additional_terms': charge.additional_terms or '',
        'borrower': await _borrower(db, booking),
    }


async def content_of(
    db: AsyncSession,
    booking: RentalBooking,
    charge: RentalCharge,
    assets: dict[UUID, EquipmentAssetDTO],
    lang: str | None = None,
) -> dict:
    """The confirmed agreement where the client confirmed one, else today's."""
    if charge.confirmed_content is not None:
        return charge.confirmed_content
    return await content_now(db, booking, charge, assets, lang)


def late_fee_per_day(content: dict) -> Decimal:
    return sum(
        (
            Decimal(line['late_fee']) * line['quantity']
            for line in content['lines']
            if line['late_fee']
        ),
        Decimal(0),
    )


async def set_additional_terms(
    db: AsyncSession, charge: RentalCharge, body: str
) -> bool:
    """Store the points added to one agreement; ``False`` where nothing moved."""
    if charge.confirmed_at is not None:
        raise ServiceRejectionError('rental_agreement_already_confirmed')
    cleaned = clean_terms(body) or None
    if cleaned == charge.additional_terms:
        return False
    charge.additional_terms = cleaned
    await db.flush()
    return True


def stamp_confirmation(charge: RentalCharge, content: dict) -> None:
    charge.confirmed_content = content
    charge.confirmed_at = datetime.now(UTC)
