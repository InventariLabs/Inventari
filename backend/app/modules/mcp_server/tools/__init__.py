"""The module's tools, registered in one deterministic order.

`tools/list` answers in registration order; the snapshot test pins it so a
renamed or reordered tool is a visible contract change, not a surprise for a
client that cached the catalogue. The read tools come first, then the two
guarded writes, then the receipts a person approves, so an agent that learned
an earlier catalogue sees it extended rather than reordered.

A tool here is its code and its argument types. Its title, its description and
those of its arguments are texts of the module's catalogs, and the permission
it needs is checked before it runs: both live in ``_catalogue``.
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
