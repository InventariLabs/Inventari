"""The link a client confirms the agreement through, and what they answer on it."""

from __future__ import annotations

from datetime import UTC, datetime
from html import escape
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import (
    PublicLinks,
    PublicLinkVisit,
    ServiceRejectionError,
    get_current_lang,
    public_page_owner,
    unknown_public_link,
)
from app.core.public_api import core_api

from . import service
from ._agreement import content_now, content_of, late_fee_per_day, stamp_confirmation
from ._availability import load_fleet
from ._charges import load_charge
from ._money import Priced, finish, load_priced
from .schemas import BookingSchema
from .schemas_charges import AgreementPage, AgreementThing

LINKS = PublicLinks('rentals', page='/public/rentals')

#: Heading, sentence, button, "if the button does not work" and footer.
_MAIL: dict[str, tuple[str, str, str, str, str, str]] = {
    'en': (
        'Rental agreement {number} from {shop}',
        'Please confirm your rental agreement',
        '{shop} asks you to read the rental agreement and confirm that you accept it.',
        'Open the agreement',
        'If the button does not work, open this address:',
        'Sent from Inventari.',
    ),
    'pl': (
        'Umowa najmu {number} — {shop}',
        'Potwierdź umowę najmu',
        '{shop} prosi o przeczytanie umowy najmu i potwierdzenie, że się na nią '
        'zgadzasz.',
        'Otwórz umowę',
        'Jeśli przycisk nie działa, otwórz ten adres:',
        'Wysłane z Inventari.',
    ),
    'de': (
        'Mietvertrag {number} von {shop}',
        'Bitte bestätigen Sie Ihren Mietvertrag',
        '{shop} bittet Sie, den Mietvertrag zu lesen und zu bestätigen.',
        'Vertrag öffnen',
        'Falls der Knopf nicht funktioniert, öffnen Sie diese Adresse:',
        'Gesendet von Inventari.',
    ),
    'fr': (
        'Contrat de location {number} de {shop}',
        'Confirmez votre contrat de location',
        '{shop} vous demande de lire le contrat de location et de le confirmer.',
        'Ouvrir le contrat',
        'Si le bouton ne fonctionne pas, ouvrez cette adresse :',
        'Envoyé par Inventari.',
    ),
    'es': (
        'Contrato de alquiler {number} de {shop}',
        'Confirme su contrato de alquiler',
        '{shop} le pide que lea el contrato de alquiler y lo confirme.',
        'Abrir el contrato',
        'Si el botón no funciona, abra esta dirección:',
        'Enviado desde Inventari.',
    ),
    'pt': (
        'Contrato de aluguer {number} de {shop}',
        'Confirme o seu contrato de aluguer',
        '{shop} pede que leia o contrato de aluguer e o confirme.',
        'Abrir o contrato',
        'Se o botão não funcionar, abra este endereço:',
        'Enviado pelo Inventari.',
    ),
}


async def _client_address(db: AsyncSession, priced: Priced) -> str | None:
    booking = priced.booking
    if booking.borrower_email:
        return booking.borrower_email
    if booking.borrower_partner_id is None:
        return None
    partner = await core_api.partners.get_async(
        db, booking.organization_id, booking.borrower_partner_id
    )
    return partner.email if partner is not None else None


async def send_link(
    db: AsyncSession, org_id: UUID, booking_id: UUID, user_id: UUID
) -> BookingSchema:
    priced = await load_priced(db, org_id, booking_id)
    booking, charge = priced.booking, priced.charge
    if booking.status == 'CANCELLED':
        raise ServiceRejectionError('rental_booking_cancelled')
    if charge.confirmed_at is not None:
        raise ServiceRejectionError('rental_agreement_already_confirmed')
    to = await _client_address(db, priced)
    if not to:
        raise ServiceRejectionError('rental_link_needs_email')
    if not await core_api.email.can_send_async(db, org_id):
        raise ServiceRejectionError('rental_link_email_not_set_up')
    state = await LINKS.issue_async(
        db, org_id, booking.id, user_id=user_id, name=booking.borrower_name
    )
    if state.url is None:
        state = await LINKS.replace_async(
            db, org_id, booking.id, user_id=user_id, name=booking.borrower_name
        )
    shop = (await public_page_owner(db, org_id)).name
    lang = get_current_lang()
    subject, heading, sentence, button, fallback, footer = _MAIL.get(lang, _MAIL['en'])
    url = str(state.url)
    body = (
        f'<p>{escape(sentence.format(shop=shop))}</p>'
        + core_api.email.render_button(url, button)
        + core_api.email.render_fallback_link(fallback, url)
    )
    sent = await core_api.email.send_async(
        to,
        subject.format(number=charge.agreement_number, shop=shop),
        core_api.email.render_shell(heading, body, footer),
        organization_id=org_id,
    )
    if not sent:
        raise ServiceRejectionError('rental_link_email_not_set_up')
    charge.link_sent_at = datetime.now(UTC)
    charge.link_sent_to = to
    return await finish(db, priced, user_id, 'LINK_SENT')


async def visited(
    db: AsyncSession, visit: PublicLinkVisit, *, for_update: bool = False
) -> Priced:
    """The booking a link names; a cancelled or vanished one reads as unknown."""
    booking = await service.find_booking(
        db, visit.organization_id, visit.record_id, for_update=for_update
    )
    if booking is None or booking.status == 'CANCELLED':
        raise unknown_public_link()
    charge = await load_charge(db, visit.organization_id, visit.record_id)
    if charge is None:
        raise unknown_public_link()
    fleet = await load_fleet(db, visit.organization_id)
    tz = await core_api.organizations.timezone_async(db, visit.organization_id)
    return Priced(booking, charge, fleet.named, tz)


async def agreement_page(db: AsyncSession, priced: Priced) -> AgreementPage:
    booking, charge = priced.booking, priced.charge
    org_id = booking.organization_id
    content = await content_of(db, booking, charge, priced.assets, get_current_lang())
    owner = await public_page_owner(db, org_id)
    organization = await core_api.organizations.get_async(db, org_id)
    return AgreementPage(
        shop_name=owner.name,
        theme=owner.theme,
        number=charge.agreement_number,
        things=[
            AgreementThing(name=line['name'], quantity=line['quantity'])
            for line in content['lines']
        ],
        starts_at=content['starts_at'],
        ends_at=content['ends_at'],
        timezone=organization.timezone if organization else 'UTC',
        country=organization.country if organization else None,
        currency=content['currency'],
        total=content['total'],
        deposit=content['deposit'],
        late_fee_per_day=late_fee_per_day(content),
        terms=content['terms'],
        additional_terms=content['additional_terms'] or None,
        confirmed_at=charge.confirmed_at,
        problem_at=charge.problem_at,
    )


async def confirm(db: AsyncSession, visit: PublicLinkVisit) -> AgreementPage:
    """Keep the agreement as the client read it; a second press changes nothing."""
    priced = await visited(db, visit, for_update=True)
    if priced.charge.confirmed_at is None:
        content = await content_now(
            db, priced.booking, priced.charge, priced.assets, get_current_lang()
        )
        stamp_confirmation(priced.charge, content)
        await finish(db, priced, None, 'AGREEMENT_CONFIRMED')
    return await agreement_page(db, priced)


async def report_problem(
    db: AsyncSession, visit: PublicLinkVisit, message: str
) -> AgreementPage:
    priced = await visited(db, visit, for_update=True)
    if priced.charge.confirmed_at is not None:
        raise ServiceRejectionError('rental_agreement_already_confirmed')
    priced.charge.problem_message = message
    priced.charge.problem_at = datetime.now(UTC)
    await finish(db, priced, None, 'AGREEMENT_PROBLEM', reason=message)
    booking = priced.booking
    if booking.created_by is not None:
        await core_api.notifications.create_async(
            db,
            booking.created_by,
            title={
                'en': 'A client reported a problem with an agreement',
                'pl': 'Klient zgłosił problem z umową',
                'de': 'Ein Kunde hat ein Problem mit einem Vertrag gemeldet',
                'fr': 'Un client a signalé un problème avec un contrat',
                'es': 'Un cliente ha comunicado un problema con un contrato',
                'pt': 'Um cliente comunicou um problema com um contrato',
            },
            content=f'{priced.charge.agreement_number} · {booking.borrower_name}',
            notification_type='warning',
            link=f'/rentals/bookings/{booking.id}',
        )
    return await agreement_page(db, priced)
