"""Sales API: the order screens' routes, and the invoice records beside them."""

from fastapi import APIRouter, Depends

from app.core.module_sdk import require_module, require_read_write

from ._router_invoice import register_invoice_routes
from ._router_orders import register_order_routes
from ._router_prices import register_price_routes
from ._router_report import register_report_routes
from ._router_settlement import register_settlement_routes
from ._router_standing import register_standing_routes

router = APIRouter(dependencies=[Depends(require_module('sales'))])

#: Every route below answers to ``sales:read`` (safe methods) or ``sales:write`` (the rest);
#: price lists, prices and settings add ``sales:manage`` on their own routes, and the cost and
#: margin columns appear only to a reader holding ``sales:margin``.
_screens = APIRouter(dependencies=[require_read_write('sales:read', 'sales:write')])
register_price_routes(_screens)
register_order_routes(_screens)
register_report_routes(_screens)
register_settlement_routes(_screens)
register_standing_routes(_screens)
router.include_router(_screens)

# An invoicing key holds neither order permission; each of these routes guards its own.
register_invoice_routes(router)
