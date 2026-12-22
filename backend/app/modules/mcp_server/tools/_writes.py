"""The two guarded write tools: create a record, correct a quantity.

Both follow the Core's own doors rather than writing a table: a record is
created through ``core_api.items.create_async``, which posts its opening
movement, and a quantity is corrected through the stock posting rules of
``backend/AGENTS.md`` — the group's anchor locked first, one
``update_quantity_async`` that writes the record, the movement and the cost
layer together, and the register's copy through the Warehouse module's public
API. The register copy is absent, not refused, when Warehouse is off: the
stock still moves and the correction says so.

The Core writes the one journal row each call makes. The reason
(``mcp_create`` / ``mcp_correction``) travels with the caller's own words and
the call id into that row, so the reader meets the source in their language
and a call's ids stay beside the change they describe. The API key itself is
never written; the journal's actor is the key's prefix, set by the
authentication path.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Annotated, Any
from uuid import UUID, uuid4

from mcp.server.mcpserver import MCPServer
from mcp_types import ToolAnnotations
from pydantic import Field

from app.core.contracts import CountDifferenceDTO, ItemCreateDTO
from app.core.public_api import core_api
from app.modules.warehouse.warehouse_api import warehouse_api

from .._db import request_session
from .._identity import current_identity, refusal
from .._screens import add_shelf_paths
from ..schemas import CorrectStockResult, ItemView

_CREATE = ToolAnnotations(destructiveHint=False, idempotentHint=False)
_CORRECT = ToolAnnotations(destructiveHint=True, idempotentHint=False)


def _refuse_a_negative_quantity(quantity: Decimal) -> None:
    """Refuse a negative quantity with a code the model can act on.

    Left to the create DTO — or to the quantity update's own schema — a
    negative number raises a validation error inside the tool, and the
    transport answers a bare "Error executing tool ..." that says neither what
    was wrong nor what to send instead.
    """
    if quantity < 0:
        raise refusal('QUANTITY_INVALID', 'quantity_not_negative')


def register_write_tools(server: MCPServer) -> None:
    @server.tool(
        name='create_item',
        title='Create a stock record',
        description=(
            'Create one stock record and put its quantity on a shelf: a new '
            'product, a new batch of one, or a unit of something. The record '
            'gets its opening movement and its history row, so it counts as '
            'stock from this call on. Name the product with name, or point at '
            'an existing product card with template_id to avoid a duplicate. '
            'Use correct_stock to change a quantity that already exists; use '
            'search_items first when the product may already be on a shelf. '
            'A location_id is required: call list_locations when you have no '
            'shelf id yet. Name the unit the quantity is counted in with '
            "unit, by its symbol in the workspace's unit catalogue (for "
            'example g or kg); with no unit the record takes the matched '
            "product card's unit, or pieces when it has none. A record that "
            "joins a card kept in another unit keeps the card's unit, with "
            'the quantity converted into it. Example: create_item(name="Olive '
            'oil", quantity=6, location_id="<a shelf id>").'
        ),
        annotations=_CREATE,
    )
    async def create_item(
        name: Annotated[
            str, Field(description='What the record is; a product or a unit name.')
        ],
        location_id: Annotated[
            UUID | None,
            Field(
                description=(
                    'The shelf the stock stands on; call list_locations for '
                    'an id. Required: a record without a shelf is not stock.'
                )
            ),
        ] = None,
        quantity: Annotated[
            Decimal, Field(description='How much arrives (0 or more).')
        ] = Decimal('1'),
        unit: Annotated[
            str | None,
            Field(
                description=(
                    'The unit the quantity is counted in, by its symbol in the '
                    "workspace's unit catalogue (for example g, kg, ml or "
                    "pcs). Omit to use the matched product card's unit, or "
                    'pieces when it has none.'
                )
            ),
        ] = None,
        brand: Annotated[str | None, Field(description='The product brand.')] = None,
        barcode: Annotated[
            str | None, Field(description='The package barcode, when there is one.')
        ] = None,
        serial_number: Annotated[
            str | None,
            Field(description='A serial number, for a record tracked by one.'),
        ] = None,
        category_id: Annotated[
            UUID | None, Field(description='The category to file the product under.')
        ] = None,
        template_id: Annotated[
            UUID | None,
            Field(
                description=(
                    'The product card to attach the record to; omit to match '
                    'one by name or barcode, or to create one.'
                )
            ),
        ] = None,
        expiry_date: Annotated[
            date | None, Field(description='The batch expiry date, when it has one.')
        ] = None,
        metadata: Annotated[
            dict[str, Any] | None,
            Field(description='Namespaced metadata; a module reads its own key.'),
        ] = None,
    ) -> ItemView:
        """Create one stock record, with its opening movement and history."""
        identity = current_identity()
        identity.require('items:write')
        # Refused by name, not by the parameter check: a client that omits
        # location_id has to learn which shelf the record needs and which
        # tool lists one, not read the server library's validation text.
        if location_id is None:
            raise refusal('LOCATION_REQUIRED', 'location_required')
        _refuse_a_negative_quantity(quantity)
        call_id = uuid4()
        unit = (unit or '').strip() or None
        async with request_session() as db:
            # Refused here by the name the other tools use: the create below
            # answers an id nobody has with an error the transport cannot word.
            shelf = await core_api.locations.get_async(
                db, identity.organization_id, location_id
            )
            if shelf is None:
                raise refusal(
                    'LOCATION_NOT_FOUND',
                    'location_not_found',
                    location_id=str(location_id),
                )
            uom = None
            if unit is not None:
                # The catalogue the product screens offer, resolved by the
                # symbol the agent typed; another organization's unit and a
                # symbol nobody seeded both read as absent.
                uom = await core_api.uoms.get_by_symbol_async(
                    db, unit, identity.organization_id
                )
                if uom is None:
                    raise refusal('UNIT_NOT_FOUND', 'unit_not_found', unit=unit)
            data = ItemCreateDTO(
                name=name,
                quantity=quantity,
                uom_id=uom.id if uom is not None else None,
                location_id=location_id,
                brand=brand,
                barcode=barcode,
                serial_number=serial_number,
                category_id=category_id,
                template_id=template_id,
                expiry_date=expiry_date,
                metadata=metadata,
            )
            item = await core_api.items.create_async(
                db,
                identity.organization_id,
                data,
                identity.user,
                history_changes={
                    'reason': 'mcp_create',
                    'mcp_request_id': str(call_id),
                },
                # A unit the agent named is its own choice, the same
                # confirmation the import makes for a sheet column: a record
                # that matches a card kept in another unit is restated in the
                # card's unit instead of stopping at the unconfirmed-difference
                # gate.
                unit_confirmed_over_template=uom is not None,
            )
            view = ItemView.from_dto(item)
            await add_shelf_paths(db, identity.organization_id, [view])
        return view

    @server.tool(
        name='correct_stock',
        title='Correct a stock quantity',
        description=(
            'Set one stock record to the quantity that is actually on the '
            'shelf, with a reason the journal can show. This writes the '
            'movement and cost layer and, when the Warehouse module is on, '
            'one adjustment document in the register; the record history and '
            'the organization log carry the reason. It is destructive: the '
            'quantity replaces what the record held. Use it after a count, '
            'never to receive or issue goods — a receipt or issue is a '
            'document, not a correction. A reason is required. Example: '
            'correct_stock(item_id="<id>", quantity=4, reason="Two bottles '
            'broke in the cold room").'
        ),
        annotations=_CORRECT,
    )
    async def correct_stock(
        item_id: Annotated[UUID, Field(description='The record id from search_items.')],
        quantity: Annotated[
            Decimal, Field(description='The quantity the shelf actually holds.')
        ],
        reason: Annotated[
            str,
            Field(
                description=(
                    'Why the quantity changes; kept in the record history and '
                    'the organization journal.'
                )
            ),
        ],
    ) -> CorrectStockResult:
        """Set one record's quantity through a locked, posted correction."""
        identity = current_identity()
        identity.require('items:write')
        reason = (reason or '').strip()
        if not reason:
            raise refusal('REASON_REQUIRED', 'reason_required')
        _refuse_a_negative_quantity(quantity)
        call_id = uuid4()
        async with request_session() as db:
            item = await core_api.items.get_async(db, identity.organization_id, item_id)
            if item is None:
                raise refusal('ITEM_NOT_FOUND', 'item_not_found', item_id=str(item_id))

            # Every group this call writes is locked first, in one order, so
            # two corrections of the same product and shelf wait for each
            # other instead of deadlocking (backend/AGENTS.md, Stock Posting
            # Rules). A record with no product card joins no group. The keys
            # come from this read because the lock is what serializes them;
            # the numbers below do not, and are read again under it.
            keys = (
                [(item.template_id, item.location_id)]
                if item.template_id is not None
                else []
            )
            await core_api.stock.lock_async(db, identity.organization_id, keys=keys)

            # What the answer and the register measure their difference
            # against is the quantity that stands once this call holds the
            # record, not the one it read before waiting for the lock. Two
            # corrections racing for one record are both measured on this value, so
            # the ledger and the register carry the same difference.
            item = await core_api.items.get_for_update_async(
                db, identity.organization_id, item_id
            )
            if item is None:
                raise refusal('ITEM_NOT_FOUND', 'item_not_found', item_id=str(item_id))
            # A record that moved to another product or shelf while this call
            # waited now writes a group this call has not locked; that group
            # is locked here too, before the first write.
            groups_now = (
                [(item.template_id, item.location_id)]
                if item.template_id is not None
                else []
            )
            new_groups = [key for key in groups_now if key not in keys]
            if new_groups:
                await core_api.stock.lock_async(
                    db, identity.organization_id, keys=new_groups
                )

            previous = item.quantity if item.quantity is not None else Decimal('0')
            delta = quantity - previous
            # The register's copy is written in the same transaction as the
            # stock, before it, so the movement can name the document as its
            # reference the way a stock take's do and the document's page
            # lists it. A module that is off answers None and the stock still
            # moves, under the call's id. A correction that changes nothing
            # leaves no document.
            recorded = None
            if delta != 0:
                batch_number = None
                if item.lot_id is not None:
                    lot = await core_api.stock.get_lot_detail_async(
                        db, identity.organization_id, item.lot_id
                    )
                    batch_number = lot.name if lot is not None else None
                recorded = await warehouse_api.record_count_differences_async(
                    db,
                    identity.organization_id,
                    identity.user_id,
                    location_id=item.location_id,
                    differences=[
                        CountDifferenceDTO(
                            item_id=item.id,
                            location_id=item.location_id,
                            product_template_id=item.template_id,
                            name=item.name,
                            quantity_delta=delta,
                            uom_id=item.uom_id,
                            batch_number=batch_number,
                            notes=reason,
                        )
                    ],
                    reference=f'mcp:{call_id}',
                    notes=reason,
                )

            updated = await core_api.items.update_quantity_async(
                db,
                identity.organization_id,
                item_id,
                quantity,
                user_id=identity.user_id,
                history_changes={
                    'reason': 'mcp_correction',
                    'reason_text': reason,
                    'mcp_request_id': str(call_id),
                },
                move_reference_type='document' if recorded else 'adjustment',
                move_reference_id=recorded[0] if recorded else call_id,
            )
            if updated is None:
                raise refusal('ITEM_NOT_FOUND', 'item_not_found', item_id=str(item_id))
            view = ItemView.from_dto(updated)
            await add_shelf_paths(db, identity.organization_id, [view])

        return CorrectStockResult(
            item=view,
            previous_quantity=previous,
            # The stored value, not the argument: the record holds three
            # decimals and the answer should read like the record.
            quantity=updated.quantity if updated.quantity is not None else quantity,
            reference=call_id,
            register_document_id=recorded[0] if recorded is not None else None,
            register_document_number=recorded[1] if recorded is not None else None,
        )
