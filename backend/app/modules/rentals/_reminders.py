"""Rental reminders: before the window ends, and once a day while late.

Both moments are read from the booking and the organization's clock, never
stored as a status. A marker on the booking makes the send idempotent: the
worker may run every few minutes, the borrower still receives one mail for
the approaching end and at most one for each organization-local day a loan
stays out.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

import markupsafe
from babel import Locale
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.module_sdk import format_datetime_for, get_logger
from app.core.public_api import core_api
from app.modules.equipment.equipment_api import EquipmentAssetDTO, equipment_api

from ._availability import late_minutes
from .events import announce_overdue_async
from .models import RentalBooking

logger = get_logger(__name__)

#: How long before the promised end the borrower hears about it.
REMINDER_WINDOW = timedelta(hours=24)
#: How often the scheduler asks whether anything is due.
CHECK_INTERVAL = timedelta(minutes=15)
DEFAULT_LANG = 'en'

LABELS: dict[str, dict[str, str]] = {
    'en': {
        'greeting': 'Hello',
        'end_subject': 'Your rental ends soon',
        'end_heading': 'Return reminder',
        'end_body': (
            'The rental of <b>{what}</b> ends on <b>{until}</b>. '
            'Please return it on time so the next borrower finds it ready.'
        ),
        'late_subject': 'Your rental is overdue',
        'late_heading': 'Overdue rental',
        'late_body': (
            'The rental of <b>{what}</b> was due on <b>{due}</b> and is '
            '<b>{late}</b> late. Please return it as soon as possible. '
            'Questions? Reply to this message to reach <b>{organization}</b>.'
        ),
        'minute_one': 'minute',
        'minute_other': 'minutes',
        'hour_one': 'hour',
        'hour_other': 'hours',
        'day_one': 'day',
        'day_other': 'days',
        'footer': 'This is an automated message from Inventari.',
    },
    'pl': {
        'greeting': 'Witaj',
        'end_subject': 'Twoje wypożyczenie wkrótce się kończy',
        'end_heading': 'Przypomnienie o zwrocie',
        'end_body': (
            'Wypożyczenie <b>{what}</b> kończy się <b>{until}</b>. '
            'Zwróć sprzęt na czas, aby następny biorca zastał go gotowym.'
        ),
        'late_subject': 'Twoje wypożyczenie jest spóźnione',
        'late_heading': 'Spóźnione wypożyczenie',
        'late_body': (
            'Wypożyczenie <b>{what}</b> miało zostać zwrócone <b>{due}</b> '
            'i jest spóźnione o <b>{late}</b>. Zwróć je jak najszybciej. '
            'Masz pytania? Odpowiedz na tę wiadomość, aby skontaktować się '
            'z <b>{organization}</b>.'
        ),
        'minute_one': 'minuta',
        'minute_few': 'minuty',
        'minute_many': 'minut',
        'minute_other': 'minuty',
        'hour_one': 'godz.',
        'hour_few': 'godz.',
        'hour_many': 'godz.',
        'hour_other': 'godz.',
        'day_one': 'dzień',
        'day_few': 'dni',
        'day_many': 'dni',
        'day_other': 'dni',
        'footer': 'To jest automatyczna wiadomość z systemu Inventari.',
    },
    'de': {
        'greeting': 'Hallo',
        'end_subject': 'Ihre Ausleihe endet bald',
        'end_heading': 'Rückgabeerinnerung',
        'end_body': (
            'Die Ausleihe von <b>{what}</b> endet am <b>{until}</b>. '
            'Bitte geben Sie sie rechtzeitig zurück, damit die nächste '
            'Person sie einsatzbereit vorfindet.'
        ),
        'late_subject': 'Ihre Ausleihe ist überfällig',
        'late_heading': 'Überfällige Ausleihe',
        'late_body': (
            'Die Ausleihe von <b>{what}</b> war am <b>{due}</b> fällig und '
            'ist <b>{late}</b> überfällig. Bitte geben Sie sie so bald wie '
            'möglich zurück. Fragen? Antworten Sie auf diese Nachricht, um '
            '<b>{organization}</b> zu erreichen.'
        ),
        'minute_one': 'Minute',
        'minute_other': 'Minuten',
        'hour_one': 'Stunde',
        'hour_other': 'Stunden',
        'day_one': 'Tag',
        'day_other': 'Tage',
        'footer': 'Dies ist eine automatische Nachricht von Inventari.',
    },
    'fr': {
        'greeting': 'Bonjour',
        'end_subject': 'Votre location se termine bientôt',
        'end_heading': 'Rappel de retour',
        'end_body': (
            'La location de <b>{what}</b> se termine le <b>{until}</b>. '
            'Veuillez la rapporter à temps pour que la personne suivante '
            'la trouve prête.'
        ),
        'late_subject': 'Votre location est en retard',
        'late_heading': 'Location en retard',
        'late_body': (
            'La location de <b>{what}</b> devait être rendue le <b>{due}</b> '
            'et a <b>{late}</b> de retard. Veuillez la rapporter dès que possible. '
            'Des questions ? Répondez à ce message pour joindre '
            '<b>{organization}</b>.'
        ),
        'minute_one': 'minute',
        'minute_other': 'minutes',
        'hour_one': 'heure',
        'hour_other': 'heures',
        'day_one': 'jour',
        'day_other': 'jours',
        'footer': "Ceci est un message automatique d'Inventari.",
    },
    'es': {
        'greeting': 'Hola',
        'end_subject': 'Su alquiler termina pronto',
        'end_heading': 'Recordatorio de devolución',
        'end_body': (
            'El alquiler de <b>{what}</b> termina el <b>{until}</b>. '
            'Devuélvalo a tiempo para que la siguiente persona lo encuentre listo.'
        ),
        'late_subject': 'Su alquiler está atrasado',
        'late_heading': 'Alquiler atrasado',
        'late_body': (
            'El alquiler de <b>{what}</b> debía devolverse el <b>{due}</b> y '
            'lleva <b>{late}</b> de retraso. Devuélvalo lo antes posible. '
            '¿Tiene preguntas? Responda a este mensaje para contactar con '
            '<b>{organization}</b>.'
        ),
        'minute_one': 'minuto',
        'minute_other': 'minutos',
        'hour_one': 'hora',
        'hour_other': 'horas',
        'day_one': 'día',
        'day_other': 'días',
        'footer': 'Este es un mensaje automático de Inventari.',
    },
    'pt': {
        'greeting': 'Olá',
        'end_subject': 'O seu aluguer termina em breve',
        'end_heading': 'Lembrete de devolução',
        'end_body': (
            'O aluguer de <b>{what}</b> termina a <b>{until}</b>. '
            'Devolva-o a tempo para que a próxima pessoa o encontre pronto.'
        ),
        'late_subject': 'O seu aluguer está atrasado',
        'late_heading': 'Aluguer atrasado',
        'late_body': (
            'O aluguer de <b>{what}</b> devia ser devolvido a <b>{due}</b> e '
            'está <b>{late}</b> atrasado. Devolva-o o mais depressa possível. '
            'Tem dúvidas? Responda a esta mensagem para contactar '
            '<b>{organization}</b>.'
        ),
        'minute_one': 'minuto',
        'minute_other': 'minutos',
        'hour_one': 'hora',
        'hour_other': 'horas',
        'day_one': 'dia',
        'day_other': 'dias',
        'footer': 'Esta é uma mensagem automática do Inventari.',
    },
}


def _labels(lang: str) -> dict[str, str]:
    return LABELS.get(lang, LABELS[DEFAULT_LANG])


def _counted(labels: dict[str, str], unit: str, count: int, lang: str) -> str:
    """The count with the unit's word in the language's plural form."""
    category = Locale.parse(lang).plural_form(count)
    word = labels.get(f'{unit}_{category}') or labels[f'{unit}_other']
    return f'{count} {word}'


def late_text(ends_at: datetime, now: datetime, lang: str) -> str:
    """How late a loan is, in minutes, hours or days by the size.

    Under an hour reads minutes, under a day hours and minutes, and a day or
    more days and hours — the same rule the screens apply client-side.
    """
    labels = _labels(lang)
    total = late_minutes(ends_at, now)
    days, rest = divmod(total, 24 * 60)
    hours, minutes = divmod(rest, 60)
    if days:
        text = _counted(labels, 'day', days, lang)
        if hours:
            text += ' ' + _counted(labels, 'hour', hours, lang)
        return text
    if hours:
        text = _counted(labels, 'hour', hours, lang)
        if minutes:
            text += ' ' + _counted(labels, 'minute', minutes, lang)
        return text
    return _counted(labels, 'minute', minutes, lang)


def _what(booking: RentalBooking, assets: dict[UUID, EquipmentAssetDTO]) -> str:
    """The units still out, by name and serial: what has to come back."""
    parts: list[str] = []
    for unit in booking.units:
        asset = assets.get(unit.item_id)
        if unit.returned_at is not None or asset is None:
            continue
        serial = f' ({asset.serial_number})' if asset.serial_number else ''
        parts.append(asset.name + serial)
    return ', '.join(parts) or '—'


async def _assets(
    db: AsyncSession, org_id: UUID, bookings: list[RentalBooking]
) -> dict[UUID, EquipmentAssetDTO]:
    """The units these bookings still have out, retired ones included."""
    item_ids = {
        unit.item_id
        for booking in bookings
        for unit in booking.units
        if unit.returned_at is None
    }
    if not item_ids:
        return {}
    assets = await equipment_api.list_bookable_assets_async(
        db, org_id, include_retired=True, item_ids=item_ids
    )
    return {asset.id: asset for asset in assets}


def _html(
    lang: str,
    heading: str,
    body: str,
    name: str,
) -> str:
    labels = _labels(lang)
    display = markupsafe.escape(name)
    return core_api.email.render_shell(
        heading,
        (f'<p>{labels["greeting"]} {display},</p><p>{body}</p>'),
        labels['footer'],
    )


async def _language_of_borrower(db: AsyncSession, booking: RentalBooking) -> str:
    """The borrower's own language, or the one who booked it for them.

    An external borrower has no account to ask, and the member who took the
    booking speaks for them; a member who borrows is asked directly.
    """
    user_id = booking.borrower_user_id or booking.created_by
    if user_id is None:
        return DEFAULT_LANG
    user = await core_api.users.get_async(db, booking.organization_id, user_id)
    language = getattr(user, 'preferred_language', None) if user is not None else None
    return language if language in LABELS else DEFAULT_LANG


async def _send_end_reminder(
    db: AsyncSession,
    booking: RentalBooking,
    assets: dict[UUID, EquipmentAssetDTO],
    now: datetime,
) -> bool:
    lang = await _language_of_borrower(db, booking)
    labels = _labels(lang)
    until = format_datetime_for(
        lang, booking.ends_at.astimezone(await _timezone(db, booking.organization_id))
    )
    body = labels['end_body'].format(
        what=markupsafe.escape(_what(booking, assets)),
        until=markupsafe.escape(until),
    )
    sent = await core_api.email.send_async(
        booking.borrower_email or '',
        labels['end_subject'],
        _html(lang, labels['end_heading'], body, booking.borrower_name),
        organization_id=booking.organization_id,
    )
    if sent:
        booking.end_reminder_sent_at = now
    return sent


async def _send_late_reminder(
    db: AsyncSession,
    booking: RentalBooking,
    assets: dict[UUID, EquipmentAssetDTO],
    now: datetime,
) -> bool:
    lang = await _language_of_borrower(db, booking)
    labels = _labels(lang)
    tz = await _timezone(db, booking.organization_id)
    due = format_datetime_for(lang, booking.ends_at.astimezone(tz))
    late = late_text(booking.ends_at, now, lang)
    organization = markupsafe.escape(
        await core_api.organizations.get_name_async(db, booking.organization_id) or '—'
    )
    body = labels['late_body'].format(
        what=markupsafe.escape(_what(booking, assets)),
        due=markupsafe.escape(due),
        late=markupsafe.escape(late),
        organization=organization,
    )
    sent = await core_api.email.send_async(
        booking.borrower_email or '',
        labels['late_subject'],
        _html(lang, labels['late_heading'], body, booking.borrower_name),
        organization_id=booking.organization_id,
    )
    if sent:
        booking.late_reminder_sent_on = now.astimezone(tz).date()
    return sent


async def _timezone(db: AsyncSession, org_id: UUID):
    return await core_api.organizations.timezone_async(db, org_id)


async def _outstanding_bookings(
    db: AsyncSession, org_id: UUID, condition
) -> list[RentalBooking]:
    return list(
        (
            await db.execute(
                select(RentalBooking)
                .options(selectinload(RentalBooking.units))
                .where(
                    RentalBooking.organization_id == org_id,
                    RentalBooking.status == 'PICKED_UP',
                    RentalBooking.borrower_email.is_not(None),
                    condition,
                )
            )
        )
        .scalars()
        .all()
    )


async def check_organization_reminders(
    db: AsyncSession, org_id: UUID, now: datetime | None = None
) -> tuple[int, int]:
    """Send what this organization owes now; answer (end, late) counts."""
    now = now or datetime.now(UTC)
    if not await core_api.email.can_send_async(db, org_id):
        return 0, 0
    tz = await core_api.organizations.timezone_async(db, org_id)
    local_today = now.astimezone(tz).date()

    due_end = await _outstanding_bookings(
        db,
        org_id,
        and_(
            RentalBooking.ends_at > now,
            RentalBooking.ends_at <= now + REMINDER_WINDOW,
            RentalBooking.end_reminder_sent_at.is_(None),
        ),
    )
    late = await _outstanding_bookings(
        db,
        org_id,
        and_(
            RentalBooking.ends_at < now,
            or_(
                RentalBooking.late_reminder_sent_on.is_(None),
                RentalBooking.late_reminder_sent_on != local_today,
            ),
        ),
    )
    assets = await _assets(db, org_id, due_end + late)
    end_sent = 0
    late_sent = 0
    for booking in due_end:
        try:
            if await _send_end_reminder(db, booking, assets, now):
                end_sent += 1
        except Exception:
            logger.exception('[rentals] end reminder failed for %s', booking.id)
    for booking in late:
        try:
            if await _send_late_reminder(db, booking, assets, now):
                late_sent += 1
        except Exception:
            logger.exception('[rentals] late reminder failed for %s', booking.id)
    await db.flush()
    return end_sent, late_sent


async def run_rental_reminder_check_async(db: AsyncSession) -> None:
    """The scheduled pass: every organization that has the module enabled."""
    now = datetime.now(UTC)
    organizations = await core_api.organizations.list_all_async(db)
    for organization in organizations:
        if not await core_api.organizations.is_module_enabled_async(
            db, organization.id, 'rentals'
        ):
            continue
        try:
            await announce_overdue_async(db, organization.id, now)
            end_sent, late_sent = await check_organization_reminders(
                db, organization.id, now
            )
            if end_sent or late_sent:
                logger.info(
                    '[rentals] reminders for %s: %d ending, %d late',
                    organization.id,
                    end_sent,
                    late_sent,
                )
        except Exception:
            logger.exception('[rentals] reminder pass failed for %s', organization.id)
    await db.flush()
