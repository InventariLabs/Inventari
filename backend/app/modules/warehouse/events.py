"""Domain events published by the warehouse module: the ``document.*`` names.

The payload contracts live in the core table. Cross-module subscribers use the
plain string values, since importing another module's code is not allowed.
"""

from enum import StrEnum


class DocumentEvent(StrEnum):
    CONFIRMED = 'document.confirmed'
    COMPLETED = 'document.completed'
    CANCELLED = 'document.cancelled'
    SHIPPED = 'document.shipped'
    RETURNED = 'document.returned'
