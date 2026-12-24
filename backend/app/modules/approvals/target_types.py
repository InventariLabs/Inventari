from enum import StrEnum

# Two shapes. A *gated* target is refused at the act itself: its module calls
# check_and_block before posting or issuing. A *requesting* target raises the
# request itself and stays pending until the decision, so it needs no gate. Each
# registers a summary provider, so the queue can describe it.
#
# A comment, not a docstring: the enum's docstring is published in the OpenAPI
# schema.


class TargetType(StrEnum):
    """A thing an approval workflow can be attached to."""

    # Gated: document_gate.py holds it at confirmation and checks before posting.
    DOCUMENT = 'document'

    # Gated: equipment/_assignment_service.py checks before an asset is handed
    # over; UI in _router_approvals.py.
    EQUIPMENT_CHECKOUT = 'equipment_checkout'

    # Requesting: confirming an order leaves it PENDING_APPROVAL
    # (_service_workflow.py); UI in _router_approval.py.
    PURCHASE_ORDER = 'purchase_order'


# The types whose request is the whole control: once released, nothing of their
# own guards them. A gated target goes back under its module's gate, which may
# still refuse it. A type missing here is treated as gated, so the closure notice
# states what the module's scope says and never promises that the item goes on.
REQUESTING_TARGET_TYPES: frozenset[str] = frozenset({TargetType.PURCHASE_ORDER})
