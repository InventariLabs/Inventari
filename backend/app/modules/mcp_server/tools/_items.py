"""Item and batch read tools."""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from mcp.server.mcpserver import MCPServer
from mcp_types import ToolAnnotations

from app.core.public_api import core_api

from .._db import request_session
from .._identity import current_identity, refusal
from .._screens import add_lot_paths, add_shelf_paths, general_lists
from ..schemas import (
    ItemDetail,
    ItemView,
    LotView,
    SearchItemsResult,
    StockRow,
)

_READ_ONLY = ToolAnnotations(readOnlyHint=True, idempotentHint=True)


def _item_view(item) -> ItemView:
    return ItemView.from_dto(item)


def register_item_tools(server: MCPServer) -> None:
    @server.tool(
        name='search_items',
        annotations=_READ_ONLY,
    )
    async def search_items(
        query: str,
        shelf_id: UUID | None = None,
        limit: int = 20,
    ) -> SearchItemsResult:
        """Search stock and catalogue records by name or barcode."""
        identity = current_identity()
        limit = max(1, min(limit, 50))
        storage_ids = [shelf_id] if shelf_id is not None else None
        async with request_session() as db:
            screens = await general_lists(db, identity.organization_id)
            summary = await core_api.items.search_stock_summary_async(
                db,
                identity.organization_id,
                storage_ids=storage_ids,
                search=query,
                quantity_above=Decimal('0'),
                limit=limit,
                hidden_tags=screens.hidden_tags,
            )
            stock = [
                StockRow(
                    **ItemView.from_dto(item).model_dump(),
                    offered_quantity=offered,
                    merged=merged,
                )
                for item, offered, merged in summary
            ]
            records: list[ItemView] = []
            if not stock:
                page = await core_api.items.search_cursor_paginated_async(
                    db,
                    identity.organization_id,
                    storage_ids=storage_ids,
                    search=query,
                    limit=limit,
                    hidden_tags=screens.hidden_tags,
                )
                records = [_item_view(item) for item in page.items]
            await add_shelf_paths(db, identity.organization_id, [*stock, *records])
        return SearchItemsResult(
            query=query, stock=stock, records=records, notice=screens.notice
        )

    @server.tool(
        name='get_item',
        annotations=_READ_ONLY,
    )
    async def get_item(
        item_id: UUID,
    ) -> ItemDetail:
        """Read one stock record and, when it has one, its batch."""
        identity = current_identity()
        async with request_session() as db:
            item = await core_api.items.get_async(db, identity.organization_id, item_id)
            if item is None:
                raise refusal('ITEM_NOT_FOUND', 'item_not_found', item_id=str(item_id))
            lot = None
            if item.lot_id is not None:
                lot_dto = await core_api.stock.get_lot_detail_async(
                    db, identity.organization_id, item.lot_id
                )
                if lot_dto is not None:
                    lot = await add_lot_paths(
                        db, identity.organization_id, LotView.from_dto(lot_dto)
                    )
            view = _item_view(item)
            await add_shelf_paths(db, identity.organization_id, [view])
        return ItemDetail(item=view, lot=lot)
