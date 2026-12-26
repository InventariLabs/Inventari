"""What the warehouse asks of the purchase orders module, when it is there.

A line naming an order line (``source_po_line_id``) can be weighed against the
order, priced in its currency and counted on it at completion, and a shelf's
capacity read beside the reorder rule. The orders module answers only while
installed and enabled; otherwise such a line is treated as naming no order.

It is an ``optional_requires`` of the manifest, reached on the call, never on
import. It requires the warehouse in turn and registers the over-order pre-post
check (``_over_order_check``).
"""

from __future__ import annotations

import importlib.util
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

if TYPE_CHECKING:
    from app.modules.purchase_orders.purchase_orders_api import PurchaseOrdersAPI

MODULE = 'purchase_orders'


async def order_side_async(db: AsyncSession, org_id: UUID) -> PurchaseOrdersAPI | None:
    """The orders module's API, or ``None`` when it is absent or switched off."""
    if importlib.util.find_spec(f'app.modules.{MODULE}') is None:
        return None
    if not await core_api.organizations.is_module_enabled_async(db, org_id, MODULE):
        return None
    from app.modules.purchase_orders.purchase_orders_api import purchase_orders_api

    return purchase_orders_api
