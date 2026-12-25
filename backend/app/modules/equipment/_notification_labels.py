"""Notification copy for this module, one entry per supported language.

A notification is stored as text, so the recipient's ``preferred_language`` picks
the entry when the row is created, and the row keeps it.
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

#: A count of days with its noun, in the case the sentences below need. Every
#: language here has one form for one day and one for any other number.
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
#: For an asset deployed to a place: "assigned to" would claim a person.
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
INSPECTION_AHEAD_TITLE: dict[str, str] = {
    'en': 'Inspection due: {item}',
    'pl': 'Zbliża się przegląd: {item}',
    'de': 'Prüfung fällig: {item}',
    'fr': 'Contrôle à prévoir : {item}',
    'es': 'Revisión próxima: {item}',
    'pt': 'Revisão próxima: {item}',
}
INSPECTION_AHEAD_CONTENT: dict[str, str] = {
    'en': '{plan} for {item} is due in {days}, on {date}.',
    'pl': '{plan}, {item}: termin za {days}, {date}.',
    'de': '{plan} für {item} ist in {days} fällig, am {date}.',
    'fr': '{plan} pour {item} est à faire dans {days}, le {date}.',
    'es': '{plan} de {item} vence en {days}, el {date}.',
    'pt': '{plan} de {item} vence em {days}, em {date}.',
}
#: Instead of "in 0 days".
INSPECTION_TODAY_CONTENT: dict[str, str] = {
    'en': '{plan} for {item} is due today, {date}.',
    'pl': '{plan}, {item}: termin mija dziś, {date}.',
    'de': '{plan} für {item} ist heute fällig, {date}.',
    'fr': '{plan} pour {item} est à faire aujourd’hui, le {date}.',
    'es': '{plan} de {item} vence hoy, {date}.',
    'pt': '{plan} de {item} vence hoje, {date}.',
}
INSPECTION_OVERDUE_TITLE: dict[str, str] = {
    'en': 'Inspection overdue: {item}',
    'pl': 'Przegląd po terminie: {item}',
    'de': 'Prüfung überfällig: {item}',
    'fr': 'Contrôle en retard : {item}',
    'es': 'Revisión vencida: {item}',
    'pt': 'Revisão atrasada: {item}',
}
INSPECTION_OVERDUE_CONTENT: dict[str, str] = {
    'en': '{plan} for {item} was due on {date} and has not been recorded.',
    'pl': '{plan}, {item}: termin minął {date}, przeglądu nie zapisano.',
    'de': '{plan} für {item} war am {date} fällig und wurde noch nicht erfasst.',
    'fr': '{plan} pour {item} était à faire le {date} et n’a pas été enregistré.',
    'es': '{plan} de {item} vencía el {date} y no se ha registrado.',
    'pt': '{plan} de {item} venceu em {date} e não foi registrada.',
}

UNKNOWN_ITEM: dict[str, str] = {
    'en': 'Unknown item',
    'pl': 'Nieznany sprzęt',
    'de': 'Unbekanntes Gerät',
    'fr': 'Équipement inconnu',
    'es': 'Equipo desconocido',
    'pt': 'Equipamento desconhecido',
}

#: When a legacy row names neither a person nor a place: the sentence must
#: never carry an empty holder.
UNKNOWN_HOLDER: dict[str, str] = {
    'en': 'an unnamed holder',
    'pl': 'nieznany posiadacz',
    'de': 'ein unbenannter Halter',
    'fr': 'un détenteur inconnu',
    'es': 'un poseedor desconocido',
    'pt': 'um responsável desconhecido',
}

#: Sent to the administrators when an attestation is answered with a problem.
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
