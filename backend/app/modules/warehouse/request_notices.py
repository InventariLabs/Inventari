"""Tell whoever asked for goods how their request is going.

A notification is stored as text, so the recipient's ``preferred_language``
picks the entry when the row is created (``core_api.notifications.localize``).
"""

from __future__ import annotations

from decimal import Decimal
from typing import Literal, cast
from uuid import UUID

from babel.numbers import format_decimal
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db_utils import after_commit
from app.core.public_api import core_api
from app.i18n.service import Language, get_unit_label

from ._schemas_requests import RequestLine
from .document_numbering_service import is_temporary_number
from .models import Document

#: The screen where a member follows their own requests; the document itself is
#: closed to somebody who may only ask.
REQUESTS_LINK = '/warehouse/requests'

Step = Literal['accepted', 'approved', 'rejected', 'cancelled', 'issued']

_TITLES: dict[Step, dict[str, str]] = {
    'accepted': {
        'en': 'Your request was accepted{number}',
        'pl': 'Twoje zapotrzebowanie zostało przyjęte{number}',
        'de': 'Ihre Anforderung wurde angenommen{number}',
        'fr': 'Votre demande a été acceptée{number}',
        'es': 'Tu solicitud fue aceptada{number}',
        'pt': 'Sua solicitação foi aceita{number}',
    },
    'approved': {
        'en': 'Your request was approved{number}',
        'pl': 'Twoje zapotrzebowanie zostało zaakceptowane{number}',
        'de': 'Ihre Anforderung wurde genehmigt{number}',
        'fr': 'Votre demande a été approuvée{number}',
        'es': 'Tu solicitud fue aprobada{number}',
        'pt': 'Sua solicitação foi aprovada{number}',
    },
    'rejected': {
        'en': 'Your request was rejected{number}',
        'pl': 'Twoje zapotrzebowanie zostało odrzucone{number}',
        'de': 'Ihre Anforderung wurde abgelehnt{number}',
        'fr': 'Votre demande a été refusée{number}',
        'es': 'Tu solicitud fue rechazada{number}',
        'pt': 'Sua solicitação foi rejeitada{number}',
    },
    'cancelled': {
        'en': 'Your request was cancelled{number}',
        'pl': 'Twoje zapotrzebowanie zostało anulowane{number}',
        'de': 'Ihre Anforderung wurde storniert{number}',
        'fr': 'Votre demande a été annulée{number}',
        'es': 'Tu solicitud fue cancelada{number}',
        'pt': 'Sua solicitação foi cancelada{number}',
    },
    'issued': {
        'en': 'Your goods have been issued{number}',
        'pl': 'Twój towar został wydany{number}',
        'de': 'Ihre Ware wurde ausgegeben{number}',
        'fr': 'Vos articles ont été sortis du stock{number}',
        'es': 'Sus artículos ya se entregaron{number}',
        'pt': 'Seus itens foram entregues{number}',
    },
}

_CONTENT: dict[Step, dict[str, str]] = {
    'accepted': {
        'en': 'The goods will be prepared for you.',
        'pl': 'Magazyn przygotuje towar.',
        'de': 'Das Lager stellt die Ware bereit.',
        'fr': "L'entrepôt va préparer les articles.",
        'es': 'El almacén preparará los artículos.',
        'pt': 'O armazém vai separar os itens.',
    },
    'approved': {
        'en': 'The goods will be prepared for you.',
        'pl': 'Magazyn przygotuje towar.',
        'de': 'Das Lager stellt die Ware bereit.',
        'fr': "L'entrepôt va préparer les articles.",
        'es': 'El almacén preparará los artículos.',
        'pt': 'O armazém vai separar os itens.',
    },
    'rejected': {
        'en': 'Open your requests to see it.',
        'pl': 'Otwórz swoje zapotrzebowania, aby je zobaczyć.',
        'de': 'Öffnen Sie Ihre Anforderungen, um sie zu sehen.',
        'fr': 'Ouvrez vos demandes pour la voir.',
        'es': 'Abre tus solicitudes para verla.',
        'pt': 'Abra suas solicitações para vê-la.',
    },
    'cancelled': {
        'en': 'Open your requests to see it.',
        'pl': 'Otwórz swoje zapotrzebowania, aby je zobaczyć.',
        'de': 'Öffnen Sie Ihre Anforderungen, um sie zu sehen.',
        'fr': 'Ouvrez vos demandes pour la voir.',
        'es': 'Abre tus solicitudes para verla.',
        'pt': 'Abra suas solicitações para vê-la.',
    },
    'issued': {
        'en': 'What you asked for has been issued.',
        'pl': 'Magazyn wydał towar z Twojego zapotrzebowania.',
        'de': 'Das Lager hat ausgegeben, was Sie angefordert haben.',
        'fr': "L'entrepôt a sorti ce que vous avez demandé.",
        'es': 'El almacén entregó lo que pediste.',
        'pt': 'O armazém entregou o que você pediu.',
    },
}

_REASON: dict[str, str] = {
    'en': 'Reason: {reason}',
    'pl': 'Powód: {reason}',
    'de': 'Grund: {reason}',
    'fr': 'Motif : {reason}',
    'es': 'Motivo: {reason}',
    'pt': 'Motivo: {reason}',
}


_PARTLY_ISSUED_TITLE: dict[str, str] = {
    'en': 'Part of what you asked for has been issued{number}',
    'pl': 'Wydano część towaru z Twojego zapotrzebowania{number}',
    'de': 'Ihre Anforderung wurde teilweise ausgegeben{number}',
    'fr': 'Votre demande a été sortie du stock en partie{number}',
    'es': 'Tu solicitud se entregó en parte{number}',
    'pt': 'Sua solicitação foi entregue em parte{number}',
}

#: One product of which less went out than was asked for, in the words of the
#: request screen.
_SHORTAGE: dict[str, str] = {
    'en': '{name}: asked for {asked}, issued {issued}, not issued {missing}',
    'pl': '{name}: poproszono o {asked}, wydano {issued}, nie wydano {missing}',
    'de': '{name}: angefordert {asked}, ausgegeben {issued}, nicht ausgegeben {missing}',
    'fr': '{name} : demandé {asked}, sorti {issued}, non sorti {missing}',
    'es': '{name}: pedido {asked}, entregado {issued}, no entregado {missing}',
    'pt': '{name}: pedido {asked}, entregue {issued}, não entregue {missing}',
}

#: A notification holds 1000 characters; a sentence cut mid-figure would lie.
_CONTENT_MAX = 1000


def _amount(quantity: Decimal | None, symbol: str | None, lang: str) -> str:
    number = format_decimal(quantity or 0, format='#,##0.###', locale=lang)
    return (
        f'{number} {get_unit_label(symbol, cast(Language, lang))}' if symbol else number
    )


def _shortages(short: list[RequestLine], lang: str) -> str:
    """A line for each of *short*, as many as the notification holds."""
    text = ''
    for line in short:
        sentence = _SHORTAGE[lang].format(
            name=line.name,
            asked=_amount(line.quantity, line.uom_symbol, lang),
            issued=_amount(line.issued_quantity, line.uom_symbol, lang),
            missing=_amount(line.missing_quantity, line.uom_symbol, lang),
        )
        longer = f'{text}\n{sentence}' if text else sentence
        if len(longer) > _CONTENT_MAX - 2:
            return f'{text}\n…'
        text = longer
    return text


async def tell_requester_async(
    db: AsyncSession,
    doc: Document,
    step: Step,
    *,
    by_user: UUID | None,
    reason: str | None = None,
) -> None:
    """Notify who asked for *doc* that it reached *step*.

    Nothing on a document nobody asked for, or on a step the asker took
    themselves. The row is written in the caller's transaction and pushed to an
    open browser once that commits.
    """
    if doc.requested_by is None or doc.requested_by == by_user:
        return
    # A draft's identifier is not a number anybody was told.
    number = '' if is_temporary_number(doc.number) else f': {doc.number}'
    localize = core_api.notifications.localize
    title = _TITLES[step]
    content = localize(_REASON, reason=reason) if reason else dict(_CONTENT[step])
    if step == 'issued':
        asked = [RequestLine.model_validate(kept) for kept in doc.asked_lines or []]
        short = [line for line in asked if line.missing_quantity]
        if short:
            title = _PARTLY_ISSUED_TITLE
            content = {lang: _shortages(short, lang) for lang in _SHORTAGE}
    notice = await core_api.notifications.create_async(
        db,
        user_id=doc.requested_by,
        title=localize(title, number=number),
        content=content,
        notification_type='warning' if step in ('rejected', 'cancelled') else 'info',
        link=REQUESTS_LINK,
        meta_data={'document_id': str(doc.id), 'kind': f'request_{step}'},
    )
    after_commit(db, lambda: core_api.notifications.publish_async(db, notice))
