"""Whether this organization still has webhooks switched on.

`require_module` guards only the router. What the module does without a person (matching
an event to endpoints, retrying a failed delivery) asks here too: otherwise switching
the module off would hide the panel while signed events kept going out.

The one exception is the announcement that this module itself went off, by which a
listener tells a switched-off module from a quiet endpoint. The switch is already saved
when that event reaches the dispatcher, so the gate would cut it off;
`announces_own_switch_off` recognises it.
"""

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

MODULE_NAME = 'webhooks'

_MODULE_DISABLED_EVENT = 'module.disabled'


async def webhooks_enabled_async(db: AsyncSession, organization_id: UUID) -> bool:
    return await core_api.organizations.is_module_enabled_async(
        db, organization_id, MODULE_NAME
    )


def announces_own_switch_off(event_wire_name: str, payload: Any) -> bool:
    """True for the ``module.disabled`` event that names *this* module.

    Another module going off while webhooks is off is not for the receiver to hear.
    """
    return (
        event_wire_name == _MODULE_DISABLED_EVENT
        and getattr(payload, 'module_name', None) == MODULE_NAME
    )
