"""The names the order screens give an order's stored status, for sentences the backend writes.

A refusal that interpolates ``AWAITING`` or ``CLOSED`` shows the reader the
stored word; the screens say "From the customer" and "Closed". The table
carries the Orders screen's own words, one entry per language.
"""

from __future__ import annotations

from app.core.module_sdk import get_current_lang

ORDER_STATUS_LABELS: dict[str, dict[str, str]] = {
    'en': {
        'OFFER': 'Offer',
        'AWAITING': 'From the customer',
        'CONFIRMED': 'Confirmed',
        'CLOSED': 'Closed',
        'CANCELLED': 'Cancelled',
    },
    'pl': {
        'OFFER': 'Oferta',
        'AWAITING': 'Od klienta',
        'CONFIRMED': 'Potwierdzone',
        'CLOSED': 'Zamknięte',
        'CANCELLED': 'Anulowane',
    },
    'de': {
        'OFFER': 'Angebot',
        'AWAITING': 'Vom Kunden',
        'CONFIRMED': 'Bestätigt',
        'CLOSED': 'Abgeschlossen',
        'CANCELLED': 'Storniert',
    },
    'fr': {
        'OFFER': 'Offre',
        'AWAITING': 'Du client',
        'CONFIRMED': 'Confirmée',
        'CLOSED': 'Clôturée',
        'CANCELLED': 'Annulée',
    },
    'es': {
        'OFFER': 'Oferta',
        'AWAITING': 'Del cliente',
        'CONFIRMED': 'Confirmado',
        'CLOSED': 'Cerrado',
        'CANCELLED': 'Cancelado',
    },
    'pt': {
        'OFFER': 'Oferta',
        'AWAITING': 'Do cliente',
        'CONFIRMED': 'Confirmado',
        'CLOSED': 'Fechado',
        'CANCELLED': 'Cancelado',
    },
}


def order_status_label(status: str) -> str:
    """The Orders screen's name for *status* in the current language, or *status* itself."""
    return ORDER_STATUS_LABELS.get(get_current_lang(), ORDER_STATUS_LABELS['en']).get(
        status, status
    )
