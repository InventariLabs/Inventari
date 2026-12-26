"""Base event payload contracts.

``extra='allow'`` tolerates the ORM objects some emitters still attach to payloads; only
the fields declared in ``_payloads.py`` are the contract.
"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict


class EventPayload(BaseModel):
    """Base class for all events passed through the unified EventBus."""

    model_config = ConfigDict(extra='allow')


class TenantEventPayload(EventPayload):
    """Base class for events that belong to a specific tenant (organization)."""

    organization_id: str


class EventValidationError(ValueError):
    """Raised when an event payload fails validation against its registered type."""

    def __init__(self, event_name: str, details: object) -> None:
        self.event_name = event_name
        self.details = details
        super().__init__(f'Invalid payload for event {event_name!r}: {details}')
