"""Allowed transitions of ``meta_data['equipment']['equipment_status']``."""

from app.core.exceptions import ServiceRejectionError

from ._status_labels import equipment_status_label

#: Set and lifted only by recorded inspections: a failed one takes the asset out
#: of use, a passing one brings it back.
OUT_OF_USE = 'OUT_OF_USE'

_ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    'AVAILABLE': {'DEPLOYED', 'MAINTENANCE', 'RETIRED'},
    'DEPLOYED': {'AVAILABLE', 'MAINTENANCE', 'RETIRED'},
    'MAINTENANCE': {'AVAILABLE', 'DEPLOYED', 'RETIRED'},
    'RETIRED': {'AVAILABLE'},
    OUT_OF_USE: {OUT_OF_USE, 'RETIRED'},
}

VALID_STATUSES = set(_ALLOWED_TRANSITIONS.keys())

#: What the metadata reader writes where an asset has no status yet: an
#: absence, not a state. It must never reach a screen.
UNKNOWN_STATUS = 'UNKNOWN'


def resolve_previous_status(value: str | None) -> str | None:
    """A previous status as the interface may show it; None when there was none."""
    if not value or value == UNKNOWN_STATUS:
        return None
    return value


def validate_transition(old_status: str | None, new_status: str) -> None:
    """Raise a ``ServiceRejectionError`` unless the transition is allowed."""
    if new_status not in VALID_STATUSES:
        raise ServiceRejectionError('equipment_status_invalid', status=new_status)

    previous = resolve_previous_status(old_status)
    if new_status == OUT_OF_USE and previous != OUT_OF_USE:
        raise ServiceRejectionError('equipment_status_out_of_use_by_inspection')
    if previous == OUT_OF_USE and new_status not in (OUT_OF_USE, 'RETIRED'):
        raise ServiceRejectionError('equipment_status_out_of_use')
    if previous is None:
        return

    allowed = _ALLOWED_TRANSITIONS.get(previous, VALID_STATUSES)
    if new_status not in allowed:
        key = (
            'equipment_status_transition_from_retired'
            if previous == 'RETIRED'
            else 'equipment_status_transition_denied'
        )
        raise ServiceRejectionError(
            key,
            old=equipment_status_label(previous),
            new=equipment_status_label(new_status),
        )
