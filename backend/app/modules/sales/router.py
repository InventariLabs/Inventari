"""Sales API: mounted once under the module's read and write permissions."""

from fastapi import APIRouter, Depends

from app.core.module_sdk import require_module, require_read_write

from ._router_orders import register_order_routes
from ._router_prices import register_price_routes
from ._router_report import register_report_routes
from ._router_settlement import register_settlement_routes

#: Every route below answers to ``sales:read`` (safe methods) or ``sales:write`` (the rest);
#: price lists, prices and settings add ``sales:manage`` on their own routes, and the cost and
#: margin columns appear only to a reader holding ``sales:margin``.
router = APIRouter(
    dependencies=[
        Depends(require_module('sales')),
        require_read_write('sales:read', 'sales:write'),
    ]
)

register_price_routes(router)
register_order_routes(router)
register_report_routes(router)
register_settlement_routes(router)
