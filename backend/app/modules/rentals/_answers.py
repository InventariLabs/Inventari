"""The answer to a request, as an e-mail and as a message to pass on.

Both are written in the language the customer sent the request in.
"""

from __future__ import annotations

from datetime import date
from html import escape
from uuid import UUID

from babel.dates import format_date
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

#: Accepted, declined, the button, the line before the address and the footer.
_WORDS: dict[str, tuple[str, str, str, str, str]] = {
    'en': (
        '{shop}: your request for {days} is confirmed.',
        '{shop}: we cannot accept your request for {days}.',
        'Open your request',
        'Your request:',
        'Sent from Inventari.',
    ),
    'pl': (
        '{shop}: potwierdzamy Twoją prośbę na {days}.',
        '{shop}: nie możemy przyjąć Twojej prośby na {days}.',
        'Otwórz prośbę',
        'Twoja prośba:',
        'Wysłane z Inventari.',
    ),
    'de': (
        '{shop}: Ihre Anfrage für {days} ist bestätigt.',
        '{shop}: Wir können Ihre Anfrage für {days} nicht annehmen.',
        'Anfrage öffnen',
        'Ihre Anfrage:',
        'Gesendet von Inventari.',
    ),
    'fr': (
        '{shop} : votre demande pour {days} est confirmée.',
        '{shop} : nous ne pouvons pas accepter votre demande pour {days}.',
        'Ouvrir votre demande',
        'Votre demande :',
        'Envoyé par Inventari.',
    ),
    'es': (
        '{shop}: su solicitud para {days} está confirmada.',
        '{shop}: no podemos aceptar su solicitud para {days}.',
        'Abrir su solicitud',
        'Su solicitud:',
        'Enviado desde Inventari.',
    ),
    'pt': (
        '{shop}: o seu pedido para {days} está confirmado.',
        '{shop}: não podemos aceitar o seu pedido para {days}.',
        'Abrir o seu pedido',
        'O seu pedido:',
        'Enviado pelo Inventari.',
    ),
}


def days_text(first: date, last: date, lang: str) -> str:
    text = format_date(first, format='medium', locale=lang)
    if last == first:
        return text
    return f'{text} – {format_date(last, format="medium", locale=lang)}'


def _sentence(accepted: bool, shop: str, days: str, lang: str) -> str:
    confirmed, declined, *_ = _WORDS.get(lang, _WORDS['en'])
    return (confirmed if accepted else declined).format(shop=shop, days=days)


def message_text(
    *, accepted: bool, shop: str, days: str, url: str | None, lang: str
) -> str:
    """What the organization copies into a text or a chat."""
    text = _sentence(accepted, shop, days, lang)
    if url is None:
        return text
    return f'{text}\n{_WORDS.get(lang, _WORDS["en"])[3]} {url}'


async def send_answer(
    db: AsyncSession,
    org_id: UUID,
    to: str,
    *,
    accepted: bool,
    shop: str,
    days: str,
    url: str | None,
    lang: str,
) -> bool:
    """Queue the answer's e-mail; False where this organization can send none."""
    if not await core_api.email.can_send_async(db, org_id):
        return False
    _, _, button, fallback, footer = _WORDS.get(lang, _WORDS['en'])
    sentence = _sentence(accepted, shop, days, lang)
    body = f'<p>{escape(sentence)}</p>'
    if url is not None:
        body += core_api.email.render_button(url, button)
        body += core_api.email.render_fallback_link(fallback, url)
    return await core_api.email.send_async(
        to,
        sentence.rstrip('.'),
        core_api.email.render_shell(escape(shop), body, footer),
        organization_id=org_id,
    )
