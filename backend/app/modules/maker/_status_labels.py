"""The names the batch screens give a run's stored status, for sentences the backend writes.

A refusal that interpolates ``IN_PROGRESS`` shows the reader the stored word;
the screens say "In progress". The table carries the batch list's own words,
one entry per language.
"""

from __future__ import annotations

from app.core.module_sdk import get_current_lang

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


def run_status_label(status: str) -> str:
    """The batch screens' name for *status* in the current language, or *status* itself."""
    return RUN_STATUS_LABELS.get(get_current_lang(), RUN_STATUS_LABELS['en']).get(
        status, status
    )
