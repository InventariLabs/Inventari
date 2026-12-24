"""The mails of the order link, in the six maintained languages.

Every one is queued only once the change it tells of is committed. What a person
typed is escaped before it reaches a mail's markup.
"""

from __future__ import annotations

import html
import re
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import cast
from uuid import UUID

from babel.numbers import format_currency, format_decimal
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import PartnerDTO
from app.core.module_sdk import (
    Language,
    after_commit,
    format_date_for,
    get_unit_label,
)
from app.core.public_api import core_api

_ADDRESS = re.compile(r'^[^@\s]+@[^@\s]+\.[^@\s]+$')


def usable_address(address: str | None) -> bool:
    return bool(address and _ADDRESS.match(address))


async def mailable(
    db: AsyncSession, organization_id: UUID, address: str | None
) -> str | None:
    """The address a mail can reach: usable, and the installation sends."""

    if not usable_address(address):
        return None
    if not await core_api.email.can_send_async(db, organization_id):
        return None
    return address


_TEXT: dict[str, dict[str, str]] = {
    'en': {
        'link_subject': '{org}: your order link',
        'link_hello': 'Hello,',
        'link_body': 'you can order from us on a web page. It shows the prices for '
        '{customer}, what we have, and where your orders stand. No account or '
        'password is needed.',
        'link_button': 'Open the order page',
        'fallback': 'If the button does not work, copy this address into your browser:',
        'link_keep': 'The link works until we replace it. It is for you only: '
        'bookmark it and do not pass it on.',
        'received_subject': 'We have your order {number}; it waits for confirmation',
        'received_body': 'Thank you. Your order has arrived and waits for '
        'confirmation. Nothing is reserved until then: we will confirm the '
        'quantities and the day in a separate message.',
        'total': 'Total with tax',
        'total_plain': 'Total',
        'wanted': 'For: {day}',
        'note': 'Note: {note}',
        'reference': 'Your order number: {reference}',
        'see_order': 'See the order',
        'withdraw': 'You can withdraw the order on your page while it waits for '
        'confirmation.',
        'new_subject': 'New order {number} from {customer}',
        'new_body': '{customer} sent an order through their link. It waits for your '
        'confirmation.',
        'new_replaces': 'It replaces order {number}, which the customer withdrew.',
        'open_order': 'Open the order',
        'footer_next': 'You can place your next order on your page, at any time:',
        'footer_button': 'Your order page',
        'footer_keep': 'The link is for you only. Do not pass it on.',
        'notice_title': 'New order from {customer}',
        'notice_body': '{number} waits for your confirmation.',
        'notice_body_replaces': '{number} replaces {replaced} and waits for your confirmation.',
        'auto': 'This is an automatically generated message from Inventari.',
    },
    'pl': {
        'link_subject': '{org}: Twój link do zamówień',
        'link_hello': 'Dzień dobry,',
        'link_body': 'zapraszamy do składania zamówień przez stronę. Zobaczysz na niej '
        'ceny dla: {customer}, to, co mamy, i stan swoich zamówień. Konto ani hasło '
        'nie są potrzebne.',
        'link_button': 'Otwórz stronę zamówień',
        'fallback': 'Jeśli przycisk nie działa, skopiuj ten adres do przeglądarki:',
        'link_keep': 'Link działa, dopóki go nie wymienimy. Jest tylko dla Ciebie: '
        'zapisz go w zakładkach i nie przekazuj dalej.',
        'received_subject': 'Przyjęliśmy zamówienie {number}, czeka na potwierdzenie',
        'received_body': 'Dziękujemy. Zamówienie dotarło i czeka na potwierdzenie. '
        'Do tego czasu nic nie jest zarezerwowane: potwierdzimy ilości i dzień '
        'osobnym mailem.',
        'total': 'Razem brutto',
        'total_plain': 'Razem',
        'wanted': 'Na kiedy: {day}',
        'note': 'Uwagi: {note}',
        'reference': 'Twój numer zamówienia: {reference}',
        'see_order': 'Zobacz zamówienie',
        'withdraw': 'Zamówienie możesz wycofać na swojej stronie, dopóki czeka na '
        'potwierdzenie.',
        'new_subject': 'Nowe zamówienie {number} od: {customer}',
        'new_body': 'Klient {customer} wysłał zamówienie przez swój link. Czeka na '
        'Twoje potwierdzenie.',
        'new_replaces': 'Zastępuje zamówienie {number}, które klient wycofał.',
        'open_order': 'Otwórz zamówienie',
        'footer_next': 'Następne zamówienie możesz złożyć na swojej stronie, o każdej '
        'porze:',
        'footer_button': 'Twoja strona zamówień',
        'footer_keep': 'Link jest tylko dla Ciebie. Nie przekazuj go dalej.',
        'notice_title': 'Nowe zamówienie: {customer}',
        'notice_body': '{number} czeka na Twoje potwierdzenie.',
        'notice_body_replaces': '{number} zastępuje {replaced} i czeka na Twoje potwierdzenie.',
        'auto': 'Wiadomość wygenerowana automatycznie przez system Inventari.',
    },
    'de': {
        'link_subject': '{org}: Ihr Bestelllink',
        'link_hello': 'Guten Tag,',
        'link_body': 'Sie können bei uns über eine Webseite bestellen. Dort sehen Sie '
        'die Preise für {customer}, was wir haben, und den Stand Ihrer Bestellungen. '
        'Ein Konto oder Passwort ist nicht nötig.',
        'link_button': 'Bestellseite öffnen',
        'fallback': 'Falls die Schaltfläche nicht funktioniert, kopieren Sie diese '
        'Adresse in Ihren Browser:',
        'link_keep': 'Der Link gilt, bis wir ihn ersetzen. Er ist nur für Sie: '
        'speichern Sie ihn als Lesezeichen und geben Sie ihn nicht weiter.',
        'received_subject': 'Ihre Bestellung {number} ist da und wartet auf '
        'Bestätigung',
        'received_body': 'Vielen Dank. Ihre Bestellung ist angekommen und wartet auf '
        'Bestätigung. Bis dahin ist nichts reserviert: Mengen und Termin bestätigen '
        'wir in einer eigenen Nachricht.',
        'total': 'Summe brutto',
        'total_plain': 'Summe',
        'wanted': 'Wunschtermin: {day}',
        'note': 'Anmerkung: {note}',
        'reference': 'Ihre Bestellnummer: {reference}',
        'see_order': 'Bestellung ansehen',
        'withdraw': 'Solange die Bestellung auf Bestätigung wartet, können Sie sie auf '
        'Ihrer Seite zurückziehen.',
        'new_subject': 'Neue Bestellung {number} von {customer}',
        'new_body': '{customer} hat über den eigenen Link bestellt. Die Bestellung '
        'wartet auf Ihre Bestätigung.',
        'new_replaces': 'Sie ersetzt die Bestellung {number}, die der Kunde zurückgezogen hat.',
        'open_order': 'Auftrag öffnen',
        'footer_next': 'Ihre nächste Bestellung können Sie jederzeit auf Ihrer Seite '
        'aufgeben:',
        'footer_button': 'Ihre Bestellseite',
        'footer_keep': 'Der Link ist nur für Sie. Geben Sie ihn nicht weiter.',
        'notice_title': 'Neue Bestellung von {customer}',
        'notice_body': '{number} wartet auf Ihre Bestätigung.',
        'notice_body_replaces': '{number} ersetzt {replaced} und wartet auf Ihre Bestätigung.',
        'auto': 'Diese Nachricht wurde automatisch von Inventari erstellt.',
    },
    'fr': {
        'link_subject': '{org} : votre lien de commande',
        'link_hello': 'Bonjour,',
        'link_body': 'vous pouvez commander chez nous sur une page web. Vous y voyez '
        'les prix pour {customer}, ce que nous avons et l’état de vos commandes. '
        'Aucun compte ni mot de passe n’est nécessaire.',
        'link_button': 'Ouvrir la page de commande',
        'fallback': 'Si le bouton ne fonctionne pas, copiez cette adresse dans votre '
        'navigateur :',
        'link_keep': 'Le lien fonctionne tant que nous ne le remplaçons pas. Il vous '
        'est réservé : ajoutez-le à vos favoris et ne le transmettez '
        'pas.',
        'received_subject': 'Nous avons reçu la commande {number}, elle attend la '
        'confirmation',
        'received_body': 'Merci. Votre commande est arrivée et attend la '
        'confirmation. Rien n’est réservé jusque-là : nous confirmerons les '
        'quantités et le jour par un message séparé.',
        'total': 'Total TTC',
        'total_plain': 'Total',
        'wanted': 'Pour le : {day}',
        'note': 'Remarque : {note}',
        'reference': 'Votre numéro de commande : {reference}',
        'see_order': 'Voir la commande',
        'withdraw': 'Vous pouvez retirer la commande sur votre page tant qu’elle '
        'attend la confirmation.',
        'new_subject': 'Nouvelle commande {number} de {customer}',
        'new_body': '{customer} a envoyé une commande par son lien. Elle attend votre '
        'confirmation.',
        'new_replaces': 'Elle remplace la commande {number}, que le client a retirée.',
        'open_order': 'Ouvrir la commande',
        'footer_next': 'Vous pouvez passer votre prochaine commande sur votre page, à '
        'tout moment :',
        'footer_button': 'Votre page de commande',
        'footer_keep': 'Le lien vous est réservé. Ne le transmettez pas.',
        'notice_title': 'Nouvelle commande de {customer}',
        'notice_body': '{number} attend votre confirmation.',
        'notice_body_replaces': '{number} remplace {replaced} et attend votre confirmation.',
        'auto': 'Ce message a été généré automatiquement par Inventari.',
    },
    'es': {
        'link_subject': '{org}: su enlace de pedidos',
        'link_hello': 'Hola:',
        'link_body': 'puede hacernos pedidos en una página web. En ella verá los '
        'precios para {customer}, lo que tenemos y el estado de sus pedidos. No hace '
        'falta cuenta ni contraseña.',
        'link_button': 'Abrir la página de pedidos',
        'fallback': 'Si el botón no funciona, copie esta dirección en su navegador:',
        'link_keep': 'El enlace funciona hasta que lo sustituyamos. Es solo para usted: '
        'guárdelo en marcadores y no lo comparta.',
        'received_subject': 'Hemos recibido el pedido {number}; espera confirmación',
        'received_body': 'Gracias. Su pedido ha llegado y espera confirmación. Hasta '
        'entonces no hay nada reservado: confirmaremos las cantidades y el día en '
        'otro mensaje.',
        'total': 'Total con impuestos',
        'total_plain': 'Total',
        'wanted': 'Para el: {day}',
        'note': 'Observaciones: {note}',
        'reference': 'Su número de pedido: {reference}',
        'see_order': 'Ver el pedido',
        'withdraw': 'Puede retirar el pedido en su página mientras espera '
        'confirmación.',
        'new_subject': 'Nuevo pedido {number} de {customer}',
        'new_body': '{customer} ha enviado un pedido por su enlace. Espera su '
        'confirmación.',
        'new_replaces': 'Sustituye al pedido {number}, que el cliente ha retirado.',
        'open_order': 'Abrir el pedido',
        'footer_next': 'Puede hacer el próximo pedido en su página, cuando quiera:',
        'footer_button': 'Su página de pedidos',
        'footer_keep': 'El enlace es solo para usted. No lo comparta.',
        'notice_title': 'Nuevo pedido de {customer}',
        'notice_body': '{number} espera su confirmación.',
        'notice_body_replaces': '{number} sustituye a {replaced} y espera su confirmación.',
        'auto': 'Este mensaje ha sido generado automáticamente por Inventari.',
    },
    'pt': {
        'link_subject': '{org}: o seu link de pedidos',
        'link_hello': 'Olá,',
        'link_body': 'pode fazer pedidos connosco numa página web. Nela vê os preços '
        'para {customer}, o que temos e o estado dos seus pedidos. Não precisa de '
        'conta nem de palavra-passe.',
        'link_button': 'Abrir a página de pedidos',
        'fallback': 'Se o botão não funcionar, copie este endereço para o navegador:',
        'link_keep': 'O link funciona até o substituirmos. É só para si: '
        'guarde-o nos favoritos e não o passe a outros.',
        'received_subject': 'Recebemos o pedido {number}; aguarda confirmação',
        'received_body': 'Obrigado. O pedido chegou e aguarda confirmação. Até lá '
        'nada fica reservado: confirmaremos as quantidades e o dia noutra mensagem.',
        'total': 'Total com impostos',
        'total_plain': 'Total',
        'wanted': 'Para: {day}',
        'note': 'Observações: {note}',
        'reference': 'O seu número de pedido: {reference}',
        'see_order': 'Ver o pedido',
        'withdraw': 'Pode retirar o pedido na sua página enquanto aguarda confirmação.',
        'new_subject': 'Novo pedido {number} de {customer}',
        'new_body': '{customer} enviou um pedido pelo seu link. Aguarda a sua '
        'confirmação.',
        'new_replaces': 'Substitui o pedido {number}, que o cliente retirou.',
        'open_order': 'Abrir o pedido',
        'footer_next': 'Pode fazer o próximo pedido na sua página, a qualquer hora:',
        'footer_button': 'A sua página de pedidos',
        'footer_keep': 'O link é só para si. Não o passe a outros.',
        'notice_title': 'Novo pedido de {customer}',
        'notice_body': '{number} aguarda a sua confirmação.',
        'notice_body_replaces': '{number} substitui {replaced} e aguarda a sua confirmação.',
        'auto': 'Esta mensagem foi gerada automaticamente pelo Inventari.',
    },
}


def words(lang: str | None) -> dict[str, str]:
    return _TEXT.get((lang or 'en')[:2], _TEXT['en'])


def notice_texts(key: str) -> dict[str, str]:
    """One notification string in every language."""

    return {lang: text[key] for lang, text in _TEXT.items()}


@dataclass(frozen=True)
class OrderedLine:
    name: str
    quantity: Decimal
    gross: Decimal
    unit: str | None = None


@dataclass(frozen=True)
class OrderedSummary:
    number: str
    lines: list[OrderedLine]
    total_gross: Decimal
    #: False where no tax is charged: the total is then not called gross.
    taxed: bool
    currency: str
    wanted_date: date | None
    reference: str | None
    note: str | None


def _paragraph(text: str) -> str:
    return f'<p>{html.escape(text)}</p>'


def _lines_html(order: OrderedSummary, lang: str, text: dict[str, str]) -> str:
    locale = lang.replace('-', '_')

    def money(amount: Decimal) -> str:
        if order.currency:
            return format_currency(amount, order.currency, locale=locale)
        return format_decimal(amount, format='#,##0.00', locale=locale)

    def amount(line: OrderedLine) -> str:
        value = format_decimal(
            line.quantity.normalize(), locale=locale, decimal_quantization=False
        )
        if not line.unit:
            return value
        label = get_unit_label(line.unit, cast(Language, lang[:2]))
        return f'{value} {html.escape(label)}'

    rows = ''.join(
        f'<li>{amount(line)} × {html.escape(line.name)}: '
        f'{html.escape(money(line.gross))}</li>'
        for line in order.lines
    )
    total = text['total' if order.taxed else 'total_plain']
    after = [f'{total}: {money(order.total_gross)}']
    if order.wanted_date:
        after.append(
            text['wanted'].format(day=format_date_for(lang, order.wanted_date))
        )
    if order.reference:
        after.append(text['reference'].format(reference=order.reference))
    if order.note:
        after.append(text['note'].format(note=order.note))
    return f'<ul>{rows}</ul>' + ''.join(_paragraph(line) for line in after)


def _call_to_action(url: str, label: str, text: dict[str, str]) -> str:
    return core_api.email.render_button(url, label) + (
        core_api.email.render_fallback_link(text['fallback'], url)
    )


def _queue(db: AsyncSession, org_id: UUID, to: str, subject: str, content: str) -> None:
    async def _send() -> None:
        await core_api.email.send_async(to, subject, content, organization_id=org_id)

    after_commit(db, _send)


async def _org_name(db: AsyncSession, org_id: UUID) -> str:
    return await core_api.organizations.get_name_async(db, org_id) or ''


async def mail_link(
    db: AsyncSession,
    org_id: UUID,
    partner: PartnerDTO,
    url: str,
    to: str,
    lang: str,
) -> None:
    """The customer's link, in the language of whoever asked for the mail."""

    text = words(lang)
    org = await _org_name(db, org_id)
    body = (
        _paragraph(text['link_hello'])
        + _paragraph(text['link_body'].format(customer=partner.name))
        + _call_to_action(url, text['link_button'], text)
        + _paragraph(text['link_keep'])
    )
    _queue(
        db,
        org_id,
        to,
        text['link_subject'].format(org=org),
        core_api.email.render_shell(html.escape(org), body, html.escape(text['auto'])),
    )


async def mail_received(
    db: AsyncSession,
    org_id: UUID,
    to: str,
    order: OrderedSummary,
    url: str,
    lang: str,
) -> None:
    """ "Received, waiting for confirmation", in the visitor's language."""

    text = words(lang)
    org = await _org_name(db, org_id)
    body = (
        _paragraph(text['received_body'])
        + _lines_html(order, lang, text)
        + _call_to_action(url, text['see_order'], text)
        + _paragraph(text['withdraw'])
    )
    _queue(
        db,
        org_id,
        to,
        text['received_subject'].format(number=order.number),
        core_api.email.render_shell(html.escape(org), body, html.escape(text['auto'])),
    )


async def mail_seller(
    db: AsyncSession,
    org_id: UUID,
    to: str,
    customer: str,
    order: OrderedSummary,
    order_id: UUID,
    lang: str,
    replaced: str | None,
) -> None:
    """The new order, in the language kept with the seller's address."""

    text = words(lang)
    org = await _org_name(db, org_id)
    url = f'{core_api.settings.public_address()}/sales/orders/{order_id}'
    body = (
        _paragraph(text['new_body'].format(customer=customer))
        + (_paragraph(text['new_replaces'].format(number=replaced)) if replaced else '')
        + _lines_html(order, lang, text)
        + _call_to_action(url, text['open_order'], text)
    )
    _queue(
        db,
        org_id,
        to,
        text['new_subject'].format(number=order.number, customer=customer),
        core_api.email.render_shell(html.escape(org), body, html.escape(text['auto'])),
    )


def confirmation_footer(url: str, lang: str) -> str:
    """What the order confirmation ends with: the way to the next order."""

    text = words(lang)
    return (
        _paragraph(text['footer_next'])
        + _call_to_action(url, text['footer_button'], text)
        + _paragraph(text['footer_keep'])
    )


def confirmation_code(url: str, lang: str) -> str:
    """What the printed confirmation ends with: the same way, to scan."""

    text = words(lang)
    code = core_api.pdf.generate_qr_base64(url)
    return (
        '<div style="display: flex; align-items: center; gap: 5mm;">'
        f'<img src="{code}" alt="" style="width: 28mm; height: 28mm;" />'
        f'<div>{html.escape(text["footer_next"].rstrip(" :\u00a0\u202f"))}.<br />'
        f'{html.escape(text["footer_keep"])}</div></div>'
    )
