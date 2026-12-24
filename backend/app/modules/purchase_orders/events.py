"""Domain events published by the purchase_orders module.

Subscribers in other modules use the string values: event names are contracts,
and importing another module's code is not allowed.
"""

from enum import StrEnum


class PurchaseOrderEvent(StrEnum):
    CONFIRMED = 'purchase_order.confirmed'
    COMPLETED = 'purchase_order.completed'
    CANCELLED = 'purchase_order.cancelled'
    RECEIVED_SHORT = 'purchase_order.received_short'
    RECEIPT_CREATED_FROM_PO = 'receipt.created_from_po'
