"""What the warehouse's To do list gets from sales: work that has no WZ yet.

Goods that arrived for a line waiting for "reserve", a WZ sent back from approval, a
late order with nothing reserved, and an invoice that failed for good. An order whose WZ is already in the warehouse's work is
not added a second time: that WZ is the task.
"""

from __future__ import annotations

from datetime import date
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import WorkItemDTO, WorkItemQueryDTO
from app.core.public_api import core_api

from ._queries import (
    Work,
    customer_orders_to_confirm,
    invoice_failures,
    open_work,
)
from ._view import partner_names

_KINDS = {'arrived', 'sent_back', 'late', 'changed'}


async def list_work_items_async(
    db: AsyncSession, org_id: UUID, query: WorkItemQueryDTO
) -> tuple[list[WorkItemDTO], int]:
    today = await core_api.organizations.today_async(db, org_id)
    work = [w for w in await open_work(db, org_id, today) if w.kind in _KINDS]
    # A "late" order with goods reserved is its WZ's work, not ours.
    work = [
        w
        for w in work
        if w.kind != 'late'
        or not any(line.quantity_reserved > 0 for line in w.order.lines)
    ]
    work = [
        w
        for w in work
        if w.order.promised_date is None or w.order.promised_date <= query.date_to
    ]
    # A failed invoice is due now, whatever date the order was promised for,
    # and so is a customer's order: it has no WZ until somebody confirms it.
    incoming = [
        Work(order, 'confirm') for order in await customer_orders_to_confirm(db, org_id)
    ]
    work = incoming + await invoice_failures(db, org_id) + work
    names = await partner_names(db, org_id, {w.order.partner_id for w in work})
    reader = await core_api.users.get_async(db, org_id, query.user_id)
    lang = getattr(reader, 'preferred_language', None) or 'en'
    items = [
        WorkItemDTO(
            kind=f'sales_{w.kind}',
            source_kind='sales_invoice_record' if w.record_id else 'sales_order',
            source_id=w.record_id or w.order.id,
            due_date=today
            if w.record_id or w.kind == 'confirm'
            else _due(w.order.promised_date, today),
            number=w.order.number,
            subject=names.get(w.order.partner_id) if w.order.partner_id else None,
            sentence=_sentence(
                w.kind,
                lang,
                names.get(w.order.partner_id) if w.order.partner_id else None,
            ),
            action_label=_LABEL['reserve' if w.kind == 'arrived' else 'open'].get(
                lang, 'Open'
            ),
            action_href=f'/sales/orders/{w.order.id}',
        )
        for w in work
    ]
    return items[: query.limit], len(items)


def _due(promised: date | None, today: date) -> date:
    return promised or today


def _sentence(kind: str, lang: str, customer: str | None) -> str:
    """What the task says, ending in the customer's name: the list shows the
    sentence alone, and a number does not say whose order it is."""
    sentence = _SENTENCE[kind].get(lang, _SENTENCE[kind]['en'])
    return f'{sentence} — {customer}' if customer else sentence


_SENTENCE: dict[str, dict[str, str]] = {
    'confirm': {
        'en': 'A customer sent this order; it waits to be confirmed',
        'pl': 'Klient przysłał to zamówienie, czeka na potwierdzenie',
        'de': 'Ein Kunde hat diesen Auftrag geschickt; er wartet auf Bestätigung',
        'fr': 'Un client a envoyé cette commande ; elle attend la confirmation',
        'es': 'Un cliente envió este pedido; espera confirmación',
        'pt': 'Um cliente enviou este pedido; aguarda confirmação',
    },
    'changed': {
        'en': 'The run or delivery an order waits for has changed',
        'pl': 'Zmieniła się produkcja lub dostawa, na którą czeka zamówienie',
        'de': 'Die Produktion oder Lieferung, auf die ein Auftrag wartet, hat sich geändert',
        'fr': "La production ou la livraison attendue d'une commande a changé",
        'es': 'Cambió la producción o la entrega que espera un pedido',
        'pt': 'A produção ou a entrega que um pedido espera mudou',
    },
    'invoice_failed': {
        'en': 'The invoice for a shipment could not be made',
        'pl': 'Nie udało się wystawić faktury za wysyłkę',
        'de': 'Die Rechnung für eine Lieferung konnte nicht erstellt werden',
        'fr': "La facture d'une livraison n'a pas pu être établie",
        'es': 'No se pudo emitir la factura de un envío',
        'pt': 'Não foi possível emitir a fatura de uma remessa',
    },
    'arrived': {
        'en': 'The goods arrived for an order that waits to be reserved',
        'pl': 'Przyszedł towar dla zamówienia czekającego na rezerwację',
        'de': 'Die Ware für einen wartenden Auftrag ist eingetroffen',
        'fr': "La marchandise d'une commande en attente est arrivée",
        'es': 'Llegó la mercancía de un pedido que espera su reserva',
        'pt': 'A mercadoria de um pedido à espera de reserva chegou',
    },
    'sent_back': {
        'en': 'The WZ of this order was sent back from approval',
        'pl': 'WZ tego zamówienia wróciło z zatwierdzania',
        'de': 'Der Lieferschein dieses Auftrags kam aus der Genehmigung zurück',
        'fr': 'Le bon de livraison de cette commande est revenu de la validation',
        'es': 'El albarán de este pedido volvió de la aprobación',
        'pt': 'A guia de saída deste pedido voltou da aprovação',
    },
    'late': {
        'en': 'The order is late and nothing is reserved for it',
        'pl': 'Zamówienie jest spóźnione i nic nie jest zarezerwowane',
        'de': 'Der Auftrag ist überfällig und nichts ist reserviert',
        'fr': "La commande est en retard et rien n'est réservé",
        'es': 'El pedido va con retraso y no hay nada reservado',
        'pt': 'O pedido está atrasado e nada está reservado',
    },
}
_LABEL: dict[str, dict[str, str]] = {
    'reserve': {
        'en': 'Reserve',
        'pl': 'Zarezerwuj',
        'de': 'Reservieren',
        'fr': 'Réserver',
        'es': 'Reservar',
        'pt': 'Reservar',
    },
    'open': {
        'en': 'Open the order',
        'pl': 'Otwórz zamówienie',
        'de': 'Auftrag öffnen',
        'fr': 'Ouvrir la commande',
        'es': 'Abrir el pedido',
        'pt': 'Abrir o pedido',
    },
}
