import json
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from app.core.events import EventPayload, SystemEvent
from app.core.logging import get_logger
from app.core.public_api import core_api

MASKED_VALUE = core_api.secrets.MASKED

logger = get_logger(__name__)

_DELIVERY_STATUS_SUCCESS = 'success'
_DELIVERY_STATUS_PENDING_RETRY = 'pending_retry'
_DELIVERY_STATUS_FAILED = 'failed'
# In-flight first attempt: row persisted BEFORE the HTTP call so a
# crash mid-delivery leaves a trace the retry worker can requeue.
_DELIVERY_STATUS_PENDING = 'pending'
# Claimed by the retry worker, its attempt in flight.
_DELIVERY_STATUS_RETRYING = 'retrying'
# An event raised while the endpoint was off: the row is the history's record
# of the gap. No worker claims it, so nothing ever sends it.
_DELIVERY_STATUS_MISSED = 'missed'

#: Why the application itself stopped trying — stable values stored on the
#: delivery row and translated in the history view. The row keeps what the
#: receiver answered to the last attempt; the reason says who stopped.
_ABANDON_CIRCUIT_BREAKER = 'circuit_breaker'
_ABANDON_WEBHOOK_DISABLED = 'webhook_disabled'
_ABANDON_WEBHOOK_DELETED = 'webhook_deleted'
_ABANDON_MODULE_DISABLED = 'module_disabled'

DEFAULT_CIRCUIT_BREAKER_THRESHOLD = 10
_RETRY_BATCH_LIMIT = 50
_RESPONSE_BODY_MAX_BYTES = 1024


#: This module's name, as the binding sees it.
MODULE_NAME = 'webhooks'

#: The shape of the outbound envelope, not of ``data`` — that follows whatever
#: the payload model for the event declares. Bump only on a change a consumer
#: must react to; additions that a reader can safely ignore stay at the current
#: number and are documented as such in docs/subsystems/WEBHOOKS.md.
SCHEMA_VERSION = 1

#: Columns of a record that mean nothing outside this installation. The
#: organization is named once, on the envelope.
_INTERNAL_ITEM_FIELDS = ('organization_id', 'deleted_by', 'uom_id')

_ITEM_QUANTITY_KEYS = (
    'quantity',
    'previous_quantity',
    'new_quantity',
    'quantity_change',
)

#: The places a stock quantity is kept to.
_QUANTITY_STEP = Decimal('0.001')


def decrypt_secret(stored: str) -> str:
    """Read a signing secret written by this module.

    Values bound to another module are refused; the two legacy shapes
    written before binding existed are still read, so endpoints created
    earlier keep signing without an intervention.
    """
    return core_api.secrets.decrypt_for_module(MODULE_NAME, stored)


def _serialize_payload(payload: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = json.loads(json.dumps(payload, default=str))
    return result


def wire_body(payload: dict[str, Any]) -> bytes:
    """The bytes a delivery sends for *payload* — the same on every attempt.

    The keys are sorted. The delivery row keeps the payload as JSONB, which
    stores an object's keys in an order of its own, and a retry reads it back
    from there: written in the order the dict was built, the first attempt and
    its retries sent the same content as two different byte strings, and the
    signature, computed over the bytes, differed with them. Sorted, the bytes
    follow from the content alone, so the row needs no copy of the body.
    """
    return json.dumps(payload, sort_keys=True).encode()


def event_name(event: SystemEvent | str) -> str:
    """Normalize an event to its wire name.

    Events reach the dispatcher as plain strings once modules contribute their
    own (``recipe.created`` and friends live in the payload registry, not in
    ``SystemEvent``), while core events arrive as the enum members that carry
    the same strings. Both shapes arrive here.
    """
    return event.value if isinstance(event, SystemEvent) else str(event)


def build_outbound_payload(
    event: SystemEvent | str, payload: EventPayload
) -> dict[str, Any]:
    return {
        'schema_version': SCHEMA_VERSION,
        'event': event_name(event),
        'timestamp': datetime.now(tz=UTC).isoformat(),
        # delivery_id is NOT set here — it is minted per target together
        # with the delivery row in dispatch_event (webhook_service.py),
        # and every attempt of that delivery — first probe and worker
        # retries alike — reuses it, so a receiver can dedup retries as
        # the same delivery. Two endpoints still never share an id:
        # receivers that follow GitHub's dedup-by-delivery-id pattern
        # would incorrectly drop the second target's delivery if they did.
        'organization_id': str(getattr(payload, 'organization_id', None)),
        'data': _outbound_data(
            event_name(event), payload.model_dump(exclude={'organization_id'})
        ),
    }


def _outbound_data(name: str, data: dict[str, object]) -> dict[str, object]:
    """An item event's ``data`` as a receiver gets it; others pass unchanged.

    Every stock quantity in it is a string of one shape, whatever wrote it,
    and the record and its changes carry no internal column.
    """
    if not name.startswith('item.'):
        return data
    result = _quantities_as_strings(data)
    for part in ('item', 'changes'):
        if isinstance(section := result.get(part), dict):
            result[part] = _quantities_as_strings(
                {
                    key: value
                    for key, value in section.items()
                    if key not in _INTERNAL_ITEM_FIELDS
                }
            )
    return result


def _quantities_as_strings(section: dict[str, object]) -> dict[str, object]:
    return {
        key: str(Decimal(str(value)).quantize(_QUANTITY_STEP))
        if key in _ITEM_QUANTITY_KEYS and value is not None
        else value
        for key, value in section.items()
    }
