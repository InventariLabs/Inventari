"""The module's tools, registered in one deterministic order.

`tools/list` answers in registration order, and the snapshot test pins it: a renamed or
reordered tool is a contract change for a client that cached the catalogue. A new tool
goes at the end.

A tool here is its code and its argument types. Its title, its descriptions and the
permission checked before it runs live in ``_catalogue`` and the module's catalogs.
"""

from __future__ import annotations

from mcp.server.mcpserver import MCPServer

from ._items import register_item_tools
from ._locations import register_location_tools
from ._receipts import register_receipt_tools
from ._stock import register_stock_tools
from ._writes import register_write_tools


def register_tools(server: MCPServer) -> None:
    register_item_tools(server)
    register_location_tools(server)
    register_stock_tools(server)
    register_write_tools(server)
    register_receipt_tools(server)


__all__ = ['register_tools']
