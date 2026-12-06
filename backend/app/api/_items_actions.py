from decimal import Decimal
from typing import Any
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    Query,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_user_storage_ids
from app.core.contracts import SystemPermission, UserContextDTO
from app.core.deps import (
    Idempotency,
    get_async_db,
    get_current_user_context,
    idempotency,
    require_permission,
)
from app.core.exceptions import (
    ConflictException,
    PeriodClosedError,  # inventory period lock mapping
    ServiceRejectionError,
    map_service_errors,
)
from app.core.public_api import core_api
from app.schemas.item import (
    Item as ItemSchema,
)
from app.schemas.item import (
    ItemConsumeRequest,
    ItemDiscardRequest,
    ItemMove,
    ItemQuantityAdd,
    ItemQuantityUpdate,
    ItemUseByRequest,
    ItemUsePartiallyRequest,
)
from app.services.items import (
    add_to_quantity,
    update_quantity,
)
from app.services.items import (
    consume_item as consume_item_service,
)
from app.services.items import (
    discard_item as discard_item_service,
)
from app.services.items import (
    move_item as move_item_service,
)
from app.services.items._open_package import (
    is_open,
    set_use_by_async,
    use_partially_async,
)
from app.services.items._query_special import get_item_or_404_async

router = APIRouter()


async def _refuse_a_raise_in_a_virtual_place(
    db: AsyncSession, current_user: UserContextDTO, item: Any
) -> None:
    """Refuse to raise a record that stands where stock is not counted.

    A used-up record stands in the virtual Consumed place, and "+1 unit" on
    its row would land the unit there: a record with a quantity that no
    list, search or counter shows. The place is named in the refusal.
    """
    if not current_user.organization_id:
        return
    place = await core_api.locations.get_async(
        db, current_user.organization_id, item.storage_location_id
    )
    # 'internal' is LocationUsage.INTERNAL as the CoreAPI DTO spells it:
    # the virtual counterparts (consumed, loss, production) are where a
    # raise would book stock nobody counts.
    if place is not None and place.usage != 'internal':
        raise ServiceRejectionError(
            'item_quantity_raise_in_virtual_location', location=place.name
        )


async def _refuse_a_part_the_unit_cannot_hold(
    db: AsyncSession, item: Any, quantity: Decimal
) -> None:
    """Refuse an amount to take off that the unit's smallest step cannot count.

    All the record holds can always be taken: an opened package holds a
    fraction of a piece, and finishing it takes exactly that. A part of that
    remainder goes through too, because the record itself is the opened
    package — a sealed number somebody typed keeps the whole-number rule.
    """
    if item.uom_id is not None and quantity != item.quantity:
        await core_api.uoms.validate_quantity_precision_async(
            db,
            item.uom_id,
            quantity,
            item.organization_id,
            allow_open_remainder=is_open(item),
        )


@router.patch('/{item_id}/quantity', response_model=ItemSchema)
async def update_item_quantity(
    item_id: UUID,
    quantity_update: ItemQuantityUpdate,
    source_document_id: UUID | None = Query(None),
    user_storage_ids: list[UUID] = Depends(get_user_storage_ids),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
    once: Idempotency = Depends(idempotency),
) -> Any:
    """Change product quantity.

    ``Idempotency-Key`` names the change: sent again, it is answered with the
    first answer instead of changing the stock a second time.
    """
    return await once.run(
        lambda: _update_item_quantity(
            item_id,
            quantity_update,
            source_document_id,
            user_storage_ids,
            current_user,
            db,
        )
    )


async def _update_item_quantity(
    item_id: UUID,
    quantity_update: ItemQuantityUpdate,
    source_document_id: UUID | None,
    user_storage_ids: list[UUID],
    current_user: UserContextDTO,
    db: AsyncSession,
) -> Any:
    item = await get_item_or_404_async(db, item_id, user_storage_ids)
    # Lowering a record, or anything on a real shelf, passes.
    if quantity_update.quantity > item.quantity:
        await _refuse_a_raise_in_a_virtual_place(db, current_user, item)
    # The unit says the smallest step it is counted in, and a piece says one.
    # Asked here rather than in the service, for the same reason the stock
    # take asks who somebody is at its own door: this is a rule about a
    # number a person typed. Inside, a conversion may legitimately produce a
    # fraction of a piece — the recipes bridge takes half a packet when half
    # a packet's weight is what the scan says left the shelf.
    if item.uom_id is not None:
        await core_api.uoms.validate_quantity_precision_async(
            db,
            item.uom_id,
            quantity_update.quantity_as_named or quantity_update.quantity,
            item.organization_id,
            allow_open_remainder=is_open(item),
        )
    try:
        return await update_quantity(
            db=db,
            item=item,
            quantity_update=quantity_update,
            user_id=current_user.id,
            source_document_id=source_document_id,
        )
    except PeriodClosedError as exc:
        raise ConflictException('PERIOD_CLOSED', str(exc)) from exc


@router.patch('/{item_id}/add', response_model=ItemSchema)
async def add_to_item_quantity(
    item_id: UUID,
    quantity_add: ItemQuantityAdd,
    source_document_id: UUID | None = Query(None),
    user_storage_ids: list[UUID] = Depends(get_user_storage_ids),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
    once: Idempotency = Depends(idempotency),
) -> Any:
    """Add to a product's quantity: the step, as consume takes one off.

    "+1 unit" sends the one it adds, and the number it is added to is read
    under the record's lock, so two devices adding one each leave the record
    two higher.

    ``Idempotency-Key`` names the step: sent again, it is answered with the
    first answer instead of adding a second time.
    """
    return await once.run(
        lambda: _add_to_item_quantity(
            item_id,
            quantity_add,
            source_document_id,
            user_storage_ids,
            current_user,
            db,
        )
    )


async def _add_to_item_quantity(
    item_id: UUID,
    quantity_add: ItemQuantityAdd,
    source_document_id: UUID | None,
    user_storage_ids: list[UUID],
    current_user: UserContextDTO,
    db: AsyncSession,
) -> Any:
    item = await get_item_or_404_async(db, item_id, user_storage_ids)
    await _refuse_a_raise_in_a_virtual_place(db, current_user, item)
    if item.uom_id is not None:
        await core_api.uoms.validate_quantity_precision_async(
            db,
            item.uom_id,
            quantity_add.quantity_as_named or quantity_add.quantity,
            item.organization_id,
        )
    try:
        return await add_to_quantity(
            db,
            item,
            quantity_add,
            user_id=current_user.id,
            source_document_id=source_document_id,
        )
    except PeriodClosedError as exc:
        raise ConflictException('PERIOD_CLOSED', str(exc)) from exc


@router.patch('/{item_id}/move', response_model=ItemSchema)
@map_service_errors
async def move_item(
    item_id: UUID,
    move_data: ItemMove,
    source_document_id: UUID | None = Query(None),
    user_storage_ids: list[UUID] = Depends(get_user_storage_ids),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
    once: Idempotency = Depends(idempotency),
) -> Any:
    """Move product to another storage location."""

    async def move() -> Any:
        item = await get_item_or_404_async(db, item_id, user_storage_ids)
        return await move_item_service(
            db=db,
            item=item,
            move_data=move_data,
            user=current_user,
            source_document_id=source_document_id,
        )

    return await once.run(move)


@router.patch('/{item_id}/consume', response_model=ItemSchema)
@map_service_errors
async def consume_item(
    item_id: UUID,
    consume_data: ItemConsumeRequest,
    source_document_id: UUID | None = Query(None),
    user_storage_ids: list[UUID] = Depends(get_user_storage_ids),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
    once: Idempotency = Depends(idempotency),
) -> Any:
    """Consume product (eaten, used)."""

    async def consume() -> Any:
        item = await get_item_or_404_async(db, item_id, user_storage_ids)
        # The same door the quantity endpoint keeps: a number a person typed
        # is asked against the unit's smallest step here, while the service
        # stays open to the conversions inside that may legitimately produce
        # a fraction.
        await _refuse_a_part_the_unit_cannot_hold(db, item, consume_data.quantity)
        return await consume_item_service(
            db=db,
            item=item,
            consume_data=consume_data,
            user=current_user,
            source_document_id=source_document_id,
        )

    return await once.run(consume)


@router.post('/{item_id}/use-partially', response_model=ItemSchema)
@map_service_errors
async def use_item_partially(
    item_id: UUID,
    use_data: ItemUsePartiallyRequest,
    user_storage_ids: list[UUID] = Depends(get_user_storage_ids),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
    once: Idempotency = Depends(idempotency),
) -> Any:
    """Open a package, or say how much of an open one is left.

    Answers with the record that is now the open package: the same one when
    it held a single unit, a new one split off when it held several.
    Sent again under the same ``Idempotency-Key``, it is answered with the
    record the first request opened rather than opening another unit.
    """

    async def use() -> Any:
        item = await get_item_or_404_async(db, item_id, user_storage_ids)
        return await use_partially_async(
            db,
            item,
            current_user,
            left=use_data.left,
            left_uom_id=use_data.left_uom_id,
            use_by=use_data.use_by,
            set_use_by='use_by' in use_data.model_fields_set,
        )

    return await once.run(use)


@router.put('/{item_id}/use-by', response_model=ItemSchema)
@map_service_errors
async def set_item_use_by(
    item_id: UUID,
    use_by_data: ItemUseByRequest,
    user_storage_ids: list[UUID] = Depends(get_user_storage_ids),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
) -> Any:
    """Edit, or with ``null`` clear, the use-by of an opened package."""
    item = await get_item_or_404_async(db, item_id, user_storage_ids)
    return await set_use_by_async(db, item, current_user, use_by_data.use_by)


@router.patch('/{item_id}/discard', response_model=ItemSchema)
@map_service_errors
async def discard_item(
    item_id: UUID,
    discard_data: ItemDiscardRequest,
    source_document_id: UUID | None = Query(None),
    user_storage_ids: list[UUID] = Depends(get_user_storage_ids),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
    once: Idempotency = Depends(idempotency),
) -> Any:
    """Discard product (expired, damaged, lost)."""

    async def discard() -> Any:
        item = await get_item_or_404_async(db, item_id, user_storage_ids)
        await _refuse_a_part_the_unit_cannot_hold(db, item, discard_data.quantity)
        return await discard_item_service(
            db=db,
            item=item,
            discard_data=discard_data,
            user=current_user,
            source_document_id=source_document_id,
        )

    return await once.run(discard)
