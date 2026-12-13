"""Document statuses in the words the screens use, for refusal sentences."""

from __future__ import annotations

from app.core.utils import pick_by_lang
from app.i18n.service import get_current_lang

#: The same words as the screens' ``warehouse:status.*``.
_EN = {
    'DRAFT': 'Draft',
    'PENDING_APPROVAL': 'Waiting for approval',
    'CONFIRMED': 'Confirmed',
    'COMPLETED': 'Completed',
    'CANCELLED': 'Cancelled',
}
_PL = {
    'DRAFT': 'Szkic',
    'PENDING_APPROVAL': 'Oczekuje na akceptację',
    'CONFIRMED': 'Potwierdzone',
    'COMPLETED': 'Zakończone',
    'CANCELLED': 'Anulowane',
}
_DE = {
    'DRAFT': 'Entwurf',
    'PENDING_APPROVAL': 'Genehmigung ausstehend',
    'CONFIRMED': 'Bestätigt',
    'COMPLETED': 'Abgeschlossen',
    'CANCELLED': 'Storniert',
}
_FR = {
    'DRAFT': 'Brouillon',
    'PENDING_APPROVAL': "En attente d'approbation",
    'CONFIRMED': 'Confirmé',
    'COMPLETED': 'Terminé',
    'CANCELLED': 'Annulé',
}
_ES = {
    'DRAFT': 'Borrador',
    'PENDING_APPROVAL': 'Aprobación pendiente',
    'CONFIRMED': 'Confirmado',
    'COMPLETED': 'Completado',
    'CANCELLED': 'Cancelado',
}
_PT = {
    'DRAFT': 'Rascunho',
    'PENDING_APPROVAL': 'Aguardando aprovação',
    'CONFIRMED': 'Confirmado',
    'COMPLETED': 'Concluído',
    'CANCELLED': 'Cancelado',
}


def status_word(status: str) -> str:
    """*status* as the reader's screen names it; an unknown one stays as stored."""
    words = pick_by_lang(
        get_current_lang(), _EN, pl=_PL, de=_DE, fr=_FR, es=_ES, pt=_PT
    )
    return words.get(status, status)
