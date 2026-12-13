"""Notification copy for this module, one entry per supported language.

A notification row is stored as text and read months later, so the language it
is written in is the language it keeps — the recipient's ``preferred_language``
picks the entry at the moment the row is created.
"""

from __future__ import annotations

from babel import Locale

WARRANTY_TITLE: dict[str, str] = {
    'en': 'Warranty expiring: {item}',
    'pl': 'Kończy się gwarancja: {item}',
    'de': 'Garantie läuft ab: {item}',
    'fr': 'Garantie bientôt expirée : {item}',
    'es': 'La garantía caduca: {item}',
    'pt': 'Garantia prestes a vencer: {item}',
}
#: ``{serial}`` is ``WARRANTY_SERIAL``, or nothing for an asset without one.
WARRANTY_CONTENT: dict[str, str] = {
    'en': 'The warranty on {item}{serial} expires in {days}, on {date}.',
    'pl': 'Gwarancja na {item}{serial} kończy się za {days}, {date}.',
    'de': 'Die Garantie für {item}{serial} läuft in {days} ab, am {date}.',
    'fr': 'La garantie de {item}{serial} expire dans {days}, le {date}.',
    'es': 'La garantía de {item}{serial} caduca en {days}, el {date}.',
    'pt': 'A garantia de {item}{serial} vence em {days}, em {date}.',
}
WARRANTY_SERIAL: dict[str, str] = {
    'en': ' (serial number {serial})',
    'pl': ' (numer seryjny {serial})',
    'de': ' (Seriennummer {serial})',
    'fr': ' (numéro de série {serial})',
    'es': ' (número de serie {serial})',
    'pt': ' (número de série {serial})',
}

#: A count of days with its noun. Every language here has one word for one day
#: and one for any other number, in the case the sentences below ask for.
DAYS_ONE: dict[str, str] = {
    'en': '{count} day',
    'pl': '{count} dzień',
    'de': '{count} Tag',
    'fr': '{count} jour',
    'es': '{count} día',
    'pt': '{count} dia',
}
DAYS_OTHER: dict[str, str] = {
    'en': '{count} days',
    'pl': '{count} dni',
    'de': '{count} Tagen',
    'fr': '{count} jours',
    'es': '{count} días',
    'pt': '{count} dias',
}


def counted_days(count: int, lang: str) -> str:
    """*count* days as *lang* says it: ``1 dzień``, ``5 dni``."""
    one = Locale.parse(lang).plural_form(count) == 'one'
    return (DAYS_ONE if one else DAYS_OTHER)[lang].format(count=count)


OVERDUE_TITLE: dict[str, str] = {
    'en': 'Overdue return: {item}',
    'pl': 'Zaległy zwrot: {item}',
    'de': 'Überfällige Rückgabe: {item}',
    'fr': 'Retour en retard : {item}',
    'es': 'Devolución vencida: {item}',
    'pt': 'Devolução atrasada: {item}',
}
OVERDUE_CONTENT: dict[str, str] = {
    'en': '{item}, assigned to {holder}, was due back {days} ago.',
    'pl': '{item}, wydany osobie {holder}, miał wrócić {days} temu.',
    'de': '{item}, zugewiesen an {holder}, war vor {days} fällig.',
    'fr': '{item}, attribué à {holder}, devait revenir il y a {days}.',
    'es': '{item}, asignado a {holder}, debía volver hace {days}.',
    'pt': '{item}, atribuído a {holder}, deveria ter sido devolvido há {days}.',
}
#: A deployment's overdue sentence: the holder is a place, and "assigned to"
#: would claim a person the record does not have.
OVERDUE_CONTENT_LOCATION: dict[str, str] = {
    'en': '{item}, standing in {holder}, was due back {days} ago.',
    'pl': '{item}, stojący w {holder}, miał wrócić {days} temu.',
    'de': '{item}, stehend in {holder}, war vor {days} fällig.',
    'fr': '{item}, se trouvant dans {holder}, devait revenir il y a {days}.',
    'es': '{item}, situado en {holder}, debía volver hace {days}.',
    'pt': '{item}, que está em {holder}, deveria ter sido devolvido há {days}.',
}

MAINTENANCE_TITLE: dict[str, str] = {
    'en': 'Maintenance due: {item}',
    'pl': 'Zbliża się przegląd: {item}',
    'de': 'Wartung fällig: {item}',
    'fr': 'Maintenance à prévoir : {item}',
    'es': 'Mantenimiento pendiente: {item}',
    'pt': 'Manutenção a fazer: {item}',
}
MAINTENANCE_CONTENT: dict[str, str] = {
    'en': '{item} has {kind} scheduled in {days}, on {date}.',
    'pl': '{item} ma zaplanowane: {kind} za {days}, {date}.',
    'de': 'Für {item} ist {kind} in {days} geplant, am {date}.',
    'fr': 'Pour {item}, {kind} est prévu dans {days}, le {date}.',
    'es': 'Para {item} hay {kind} programado en {days}, el {date}.',
    'pt': '{item} tem {kind} programado para daqui a {days}, em {date}.',
}

#: When the assignment or the log points at a missing item.
UNKNOWN_ITEM: dict[str, str] = {
    'en': 'Unknown item',
    'pl': 'Nieznany sprzęt',
    'de': 'Unbekanntes Gerät',
    'fr': 'Équipement inconnu',
    'es': 'Equipo desconocido',
    'pt': 'Equipamento desconhecido',
}

#: When a legacy row names neither a person nor a place. Current paths
#: cannot write one, but a notification must never format an empty holder
#: into the sentence.
UNKNOWN_HOLDER: dict[str, str] = {
    'en': 'an unnamed holder',
    'pl': 'nieznany posiadacz',
    'de': 'ein unbenannter Halter',
    'fr': 'un détenteur inconnu',
    'es': 'un poseedor desconocido',
    'pt': 'um responsável desconhecido',
}

#: An attestation answered with a problem. The problem is stored on the
#: response, and the administrators are told about it.
DISPUTE_TITLE: dict[str, str] = {
    'en': 'Problem reported: {item}',
    'pl': 'Zgłoszono problem: {item}',
    'de': 'Problem gemeldet: {item}',
    'fr': 'Problème signalé : {item}',
    'es': 'Problema notificado: {item}',
    'pt': 'Problema informado: {item}',
}
DISPUTE_CONTENT: dict[str, str] = {
    'en': '{holder} answered the attestation “{campaign}” about {item}: {reason}',
    'pl': '{holder} odpowiedział(a) w atestacji „{campaign}” w sprawie {item}: {reason}',
    'de': '{holder} hat in der Attestierung „{campaign}“ zu {item} geantwortet: {reason}',
    'fr': '{holder} a répondu à l’attestation « {campaign} » au sujet de {item} : {reason}',
    'es': '{holder} respondió a la atestación «{campaign}» sobre {item}: {reason}',
    'pt': '{holder} respondeu à atestação “{campaign}” sobre {item}: {reason}',
}
