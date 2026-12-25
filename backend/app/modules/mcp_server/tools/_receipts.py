"""A receipt an agent prepares and a person approves.

The agent reads the supplier's paper; this writes what it read as one draft
document through the Warehouse module's public API and moves no stock. The
second tool reads what the person decided.
"""

from __future__ import annotations

from datetime import date
from typing import Annotated
from uuid import UUID

from mcp.server.mcpserver import MCPServer
from mcp_types import ToolAnnotations
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ReceiptLineToPrepareDTO, ReceiptToPrepareDTO
from app.core.public_api import core_api
from app.modules.warehouse.warehouse_api import warehouse_api

from .._db import request_session
from .._identity import current_identity, refusal
from ..schemas import ReceiptView
from ._quantity import StockQuantity

_PREPARE = ToolAnnotations(destructiveHint=False, idempotentHint=True)
_READ = ToolAnnotations(readOnlyHint=True)


def _text(longest: int) -> StringConstraints:
    return StringConstraints(strip_whitespace=True, min_length=1, max_length=longest)


class ReceiptLine(BaseModel):
    # A field spelled another way is refused: dropped in silence, a lot or a
    # date would be missing from the receipt with nobody told.
    model_config = ConfigDict(extra='forbid')

    name: Annotated[str, _text(255)]
    quantity: StockQuantity
    unit: str | None = None
    product_template_id: UUID | None = None
    barcode: Annotated[str, _text(50)] | None = None
    sku: Annotated[str, _text(50)] | None = None
    batch_number: Annotated[str, _text(100)] | None = None
    expiry_date: date | None = None


async def _require_warehouse_async(db: AsyncSession, org_id: UUID) -> None:
    if not await core_api.organizations.is_module_enabled_async(
        db, org_id, 'warehouse'
    ):
        raise refusal('WAREHOUSE_OFF', 'warehouse_off')


def register_receipt_tools(server: MCPServer) -> None:
    @server.tool(name='prepare_receipt', annotations=_PREPARE)
    async def prepare_receipt(
        supplier: Annotated[str, _text(255)],
        document_number: Annotated[str, _text(100)],
        lines: Annotated[list[ReceiptLine], Field(min_length=1)],
        location_id: UUID | None = None,
        notes: Annotated[str, _text(1500)] | None = None,
    ) -> ReceiptView:
        """Write a supplier's document down as one receipt for a person."""
        identity = current_identity()
        for position, line in enumerate(lines, 1):
            if line.quantity <= 0:
                raise refusal(
                    'QUANTITY_INVALID', 'line_quantity_positive', line=position
                )
        data = ReceiptToPrepareDTO(
            supplier=supplier,
            document_number=document_number,
            lines=[ReceiptLineToPrepareDTO(**line.model_dump()) for line in lines],
            location_id=location_id,
            notes=notes,
        )
        async with request_session() as db:
            await _require_warehouse_async(db, identity.organization_id)
            prepared = await warehouse_api.prepare_receipt_async(
                db, identity.organization_id, data, identity.user_id
            )
        return ReceiptView.from_dto(prepared)

    @server.tool(name='get_receipt_status', annotations=_READ)
    async def get_receipt_status(document_id: UUID) -> ReceiptView:
        """Read what a person decided about a receipt."""
        identity = current_identity()
        async with request_session() as db:
            await _require_warehouse_async(db, identity.organization_id)
            receipt = await warehouse_api.get_prepared_receipt_async(
                db, identity.organization_id, document_id
            )
        if receipt is None:
            raise refusal(
                'RECEIPT_NOT_FOUND',
                'receipt_not_found',
                document_id=str(document_id),
            )
        return ReceiptView.from_dto(receipt)
