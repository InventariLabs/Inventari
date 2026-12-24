"""The batch list's own words for a run's stored status, for refusal sentences."""

from __future__ import annotations

from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import Language, get_error_message

RUN_STATUS_LABELS: dict[str, dict[str, str]] = {
    'en': {
        'DRAFT': 'Draft',
        'IN_PROGRESS': 'In progress',
        'COMPLETED': 'Completed',
        'CANCELLED': 'Cancelled',
    },
    'pl': {
        'DRAFT': 'Szkic',
        'IN_PROGRESS': 'W toku',
        'COMPLETED': 'Zakończone',
        'CANCELLED': 'Anulowane',
    },
    'de': {
        'DRAFT': 'Entwurf',
        'IN_PROGRESS': 'In Arbeit',
        'COMPLETED': 'Abgeschlossen',
        'CANCELLED': 'Storniert',
    },
    'fr': {
        'DRAFT': 'Brouillon',
        'IN_PROGRESS': 'En cours',
        'COMPLETED': 'Terminé',
        'CANCELLED': 'Annulé',
    },
    'es': {
        'DRAFT': 'Borrador',
        'IN_PROGRESS': 'En curso',
        'COMPLETED': 'Completado',
        'CANCELLED': 'Cancelado',
    },
    'pt': {
        'DRAFT': 'Rascunho',
        'IN_PROGRESS': 'Em andamento',
        'COMPLETED': 'Concluída',
        'CANCELLED': 'Cancelada',
    },
}


class RunStatusRejectionError(ServiceRejectionError):
    """A refusal whose sentence names the run's status as the batch screens do.

    ``kwargs['status']`` stays the stored code; only the words are translated,
    in whichever language the sentence is asked for.
    """

    def sentence(self, lang: Language) -> str:
        status = str(self.kwargs['status'])
        labels = RUN_STATUS_LABELS.get(lang, RUN_STATUS_LABELS['en'])
        return get_error_message(
            self.sentence_key or self.key, lang, status=labels.get(status, status)
        )
