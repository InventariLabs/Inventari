"""Notification copy for this module, one entry per supported language.

A notification is stored as text, so it keeps the language of the recipient's
``preferred_language`` at the moment the row is created.
"""

from __future__ import annotations

AUTO_DISABLED_TITLE: dict[str, str] = {
    'en': 'Webhook "{name}" switched off',
    'pl': 'Webhook „{name}” wyłączony',
    'de': 'Webhook „{name}“ abgeschaltet',
    'fr': 'Webhook « {name} » désactivé',
    'es': 'Webhook «{name}» desactivado',
    'pt': 'Webhook "{name}" desativado',
}
AUTO_DISABLED_CONTENT: dict[str, str] = {
    # The text names where to read the cause and does not guess it: the last attempt can
    # have failed on something no address edit fixes, such as an unreadable signing
    # secret.
    'en': (
        'After {failures} deliveries in a row failed, the webhook "{name}" was '
        'switched off. The cause of the last attempt is named in the delivery '
        'log.'
    ),
    'pl': (
        'Po {failures} nieudanych dostarczeniach z rzędu webhook „{name}” '
        'został wyłączony. Przyczyna ostatniej próby jest zapisana w '
        'dzienniku dostaw.'
    ),
    'de': (
        'Nach {failures} fehlgeschlagenen Zustellungen in Folge wurde der '
        'Webhook „{name}“ abgeschaltet. Die Ursache des letzten Versuchs '
        'steht im Zustellprotokoll.'
    ),
    'fr': (
        'Après {failures} livraisons échouées consécutives, le webhook '
        '« {name} » a été désactivé. La cause de la dernière tentative '
        'figure dans le journal des livraisons.'
    ),
    'es': (
        'Tras {failures} entregas fallidas seguidas, el webhook «{name}» se ha '
        'desactivado. La causa del último intento consta en el registro de '
        'entregas.'
    ),
    'pt': (
        'Após {failures} entregas malsucedidas seguidas, o webhook "{name}" foi '
        'desativado. A causa da última tentativa está registrada no log de '
        'entrega.'
    ),
}
