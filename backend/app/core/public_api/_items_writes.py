from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    ItemCreateDTO,
    ItemDTO,
    ItemUpdateDTO,
    UserContextDTO,
)
from app.core.exceptions import ContractViolationError
from app.core.public_api._access import writes
from app.schemas.item import ItemCreate, ItemUpdate
from app.services.items import (
    bind_item_to_template_async,
    create_item,
    delete_item,
    get_any_by_id_async,
    get_by_id_async,
    purge_item,
    update_item,
)


class CoreItemsWritesMixin:
    """Write methods for CoreItemsAPI (create, update, delete, purge)."""

    @writes
    async def create_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        data: ItemCreateDTO,
        user: UserContextDTO,
        *,
        source_document_id: UUID | None = None,
        history_changes: dict[str, Any] | None = None,
        post_the_change: bool = True,
        unit_confirmed_over_template: bool = False,
        currency_carried_from_record: bool = False,
    ) -> ItemDTO:
        """Create an item through the standard service pipeline.

        The service files the record in ``user.organization_id``, so an
        *organization_id* that differs from it is refused with
        ``ContractViolationError``. *post_the_change* is False for a caller that posts
        the new stock's movement itself.

        *history_changes* travels onto the record's birth row. An inflow the caller
        bought — not one it moved or made — says ``purchase: True`` there, and the
        spending reports count it as a purchase. A birth whose history names no
        ``reason`` is read as one without the mark.

        ``unit_confirmed_over_template`` is the operator's confirmation that the record
        may name another unit than its card; without it such a create is refused (see
        ``ItemCreate``).

        ``currency_carried_from_record`` says the price and its currency are read off an
        existing record (a split remainder), not stated in the organization's money,
        which may have changed since.
        """
        if organization_id != user.organization_id:
            raise ContractViolationError(
                'core_api.items.create_async: organization_id does not match the '
                'organization of the user the record is written for'
            )
        payload = data.model_dump()
        lot_id = payload.pop('lot_id')
        owner_id = payload.pop('owner_id')
        price = payload['purchase_price']
        if price is not None and price < 0:
            # A module copies a stored record or a document line onward (a split
            # remainder, a counted twin, a receipt): a price below zero that already
            # stands is carried as it is. The lower bound is for a price a request
            # names; the column's ceiling holds here too.
            item_create = ItemCreate(**{**payload, 'purchase_price': None}).model_copy(
                update={'purchase_price': price}
            )
        else:
            item_create = ItemCreate(**payload)
        item = await create_item(
            db=db,
            item_in=item_create,
            user=user,
            source_document_id=source_document_id,
            history_changes=history_changes,
            post_the_change=post_the_change,
            unit_confirmed_over_template=unit_confirmed_over_template,
            currency_carried_from_record=currency_carried_from_record,
            lot_id=lot_id,
            owner_id=owner_id,
        )
        return ItemDTO.model_validate(item)

    @writes
    async def update_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        item_id: UUID,
        data: ItemUpdateDTO,
        user: UserContextDTO,
        *,
        bulk: bool = False,
    ) -> ItemDTO | None:
        """Update one item. ``bulk=True`` marks the edit as one of a batch, in its
        journal entry's ``meta_data.bulk``.
        """
        item = await get_by_id_async(db, organization_id, item_id)
        if not item:
            return None

        item_update = ItemUpdate(**data.model_dump(exclude_unset=True))
        updated = await update_item(
            db=db, item=item, item_in=item_update, user=user, bulk=bulk
        )
        return ItemDTO.model_validate(updated)

    @writes
    async def bind_template_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        item_id: UUID,
        template_id: UUID,
        *,
        user_id: UUID | None = None,
        source_document_id: UUID | None = None,
        unit_confirmed_over_template: bool = False,
    ) -> ItemDTO | None:
        """Point a record at its product card.

        For a record that predates its card, when a document moves its goods: the stock
        ledger is kept per card. Quantity and identity stay the record's own; a record
        naming no unit takes its card's.

        The change is written to the record's history and the organization's journal. A
        record kept in another unit than its card is refused, unless the operator
        confirmed the difference (*unit_confirmed_over_template*): then it is restated
        into the card's unit and its history keeps the choice.
        """
        item = await get_by_id_async(db, organization_id, item_id)
        if item is None:
            return None
        await bind_item_to_template_async(
            db,
            item,
            organization_id,
            template_id,
            user_id=user_id,
            source_document_id=source_document_id,
            unit_confirmed_over_template=unit_confirmed_over_template,
        )
        return ItemDTO.model_validate(item)

    @writes
    async def soft_delete_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        item_id: UUID,
        user: UserContextDTO,
        reason: str | None = None,
        notes: str | None = None,
    ) -> bool:
        item = await get_by_id_async(db, organization_id, item_id)
        if not item:
            return False

        await delete_item(db, item, user, reason=reason, notes=notes)
        return True

    @writes
    async def purge_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        item_id: UUID,
        user: UserContextDTO,
        reason: str | None = None,
    ) -> bool:
        item = await get_any_by_id_async(db, organization_id, item_id)
        if not item:
            return False

        await purge_item(db, item, user, reason=reason)
        return True
