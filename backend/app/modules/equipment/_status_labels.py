"""The screens' names for the stored statuses, for sentences the backend writes.

Keep them equal to the ``status`` and ``attestation.status`` blocks of the
frontend catalogues, so a refusal names a state as the page next to it does.
"""

from __future__ import annotations

from app.i18n.service import get_current_lang

EQUIPMENT_STATUS_LABELS: dict[str, dict[str, str]] = {
    'en': {
        'AVAILABLE': 'Available',
        'DEPLOYED': 'Checked Out',
        'MAINTENANCE': 'Maintenance',
        'RETIRED': 'Retired',
        'OUT_OF_USE': 'Out of Use',
    },
    'pl': {
        'AVAILABLE': 'Dostępny',
        'DEPLOYED': 'Wydany',
        'MAINTENANCE': 'W serwisie',
        'RETIRED': 'Wycofany',
        'OUT_OF_USE': 'Wyłączony z użytku',
    },
    'de': {
        'AVAILABLE': 'Verfügbar',
        'DEPLOYED': 'Ausgeliehen',
        'MAINTENANCE': 'Wartung',
        'RETIRED': 'Ausgemustert',
        'OUT_OF_USE': 'Außer Betrieb',
    },
    'fr': {
        'AVAILABLE': 'Disponible',
        'DEPLOYED': 'Emprunté',
        'MAINTENANCE': 'Maintenance',
        'RETIRED': 'Retiré',
        'OUT_OF_USE': 'Hors service',
    },
    'es': {
        'AVAILABLE': 'Disponible',
        'DEPLOYED': 'Prestado',
        'MAINTENANCE': 'Mantenimiento',
        'RETIRED': 'Retirado',
        'OUT_OF_USE': 'Fuera de servicio',
    },
    'pt': {
        'AVAILABLE': 'Disponível',
        'DEPLOYED': 'Entregue',
        'MAINTENANCE': 'Manutenção',
        'RETIRED': 'Baixado',
        'OUT_OF_USE': 'Fora de uso',
    },
}

CAMPAIGN_STATUS_LABELS: dict[str, dict[str, str]] = {
    'en': {
        'DRAFT': 'Draft',
        'ACTIVE': 'Active',
        'COMPLETED': 'Closed',
        'CANCELLED': 'Cancelled',
    },
    'pl': {
        'DRAFT': 'Szkic',
        'ACTIVE': 'Aktywna',
        'COMPLETED': 'Zamknięta',
        'CANCELLED': 'Anulowana',
    },
    'de': {
        'DRAFT': 'Entwurf',
        'ACTIVE': 'Aktiv',
        'COMPLETED': 'Abgeschlossen',
        'CANCELLED': 'Abgebrochen',
    },
    'fr': {
        'DRAFT': 'Brouillon',
        'ACTIVE': 'Active',
        'COMPLETED': 'Clôturée',
        'CANCELLED': 'Annulée',
    },
    'es': {
        'DRAFT': 'Borrador',
        'ACTIVE': 'Activa',
        'COMPLETED': 'Cerrada',
        'CANCELLED': 'Cancelada',
    },
    'pt': {
        'DRAFT': 'Rascunho',
        'ACTIVE': 'Ativa',
        'COMPLETED': 'Encerrada',
        'CANCELLED': 'Cancelada',
    },
}


def _label(table: dict[str, dict[str, str]], status: str) -> str:
    """The screens' name for *status* in the current language, or *status* itself."""
    return table.get(get_current_lang(), table['en']).get(status, status)


def equipment_status_label(status: str) -> str:
    return _label(EQUIPMENT_STATUS_LABELS, status)


def campaign_status_label(status: str) -> str:
    return _label(CAMPAIGN_STATUS_LABELS, status)
