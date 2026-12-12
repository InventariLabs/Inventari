"""Domain events published by the sales module.

Cross-module subscribers use the plain string values: an event name is a contract,
another module's code is not.
"""

from enum import StrEnum


class SalesEvent(StrEnum):
    ORDER_CONFIRMED = 'sales_order.confirmed'
    ORDER_CANCELLED = 'sales_order.cancelled'
