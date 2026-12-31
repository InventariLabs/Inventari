"""The production list's own words for a run's stored status, for refusal sentences."""

from __future__ import annotations

from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import Language, get_error_message

RUN_STATUS_LABELS: dict[str, dict[str, str]] = {
    'en': {
        'DRAFT': 'Planned',
        'IN_PROGRESS': 'In progress',
        'COMPLETED': 'Done',
        'CANCELLED': 'Cancelled',
        'REVERSED': 'Undone',
    },
    'pl': {
        'DRAFT': 'Zaplanowane',
        'IN_PROGRESS': 'W robocie',
        'COMPLETED': 'Gotowe',
        'CANCELLED': 'Anulowane',
        'REVERSED': 'Cofnięte',
    },
    'de': {
        'DRAFT': 'Geplant',
        'IN_PROGRESS': 'In Arbeit',
        'COMPLETED': 'Fertig',
        'CANCELLED': 'Storniert',
        'REVERSED': 'Zurückgenommen',
    },
    'fr': {
        'DRAFT': 'Planifiée',
        'IN_PROGRESS': 'En cours',
        'COMPLETED': 'Prête',
        'CANCELLED': 'Annulée',
        'REVERSED': 'Clôture annulée',
    },
    'es': {
        'DRAFT': 'Planificada',
        'IN_PROGRESS': 'En curso',
        'COMPLETED': 'Lista',
        'CANCELLED': 'Cancelada',
        'REVERSED': 'Deshecha',
    },
    'pt': {
        'DRAFT': 'Planejado',
        'IN_PROGRESS': 'Em andamento',
        'COMPLETED': 'Pronto',
        'CANCELLED': 'Cancelado',
        'REVERSED': 'Desfeito',
    },
}


class RunStatusRejectionError(ServiceRejectionError):
    """A refusal whose sentence names the run's status as the production screens do.

    ``kwargs['status']`` stays the stored code; only the words are translated,
    in whichever language the sentence is asked for.
    """

    def sentence(self, lang: Language) -> str:
        status = str(self.kwargs['status'])
        labels = RUN_STATUS_LABELS.get(lang, RUN_STATUS_LABELS['en'])
        return get_error_message(
            self.sentence_key or self.key, lang, status=labels.get(status, status)
        )
