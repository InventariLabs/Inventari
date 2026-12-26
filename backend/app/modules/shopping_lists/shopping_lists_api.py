"""Public API for shopping list operations — exposed for other modules (e.g., recipes).

Follows the approvals_api / warehouse_api pattern: module owns its API,
other modules import the singleton directly.
"""

from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    ShoppingListDTO,
    ShoppingListItemCreateDTO,
    ShoppingListItemDTO,
    UomDTO,
)
from app.i18n import Language
from app.i18n.service import get_current_lang, get_error_message
from app.modules.shopping_lists.models import ShoppingListItem

if TYPE_CHECKING:
    from app.modules.shopping_lists.models import ShoppingList


async def _require_module_enabled(db: AsyncSession, org_id: UUID) -> None:
    """Cross-Module API Contracts §3: the API must be safe to call when the
    module is disabled — writers raise a clean PermissionError (mapped to 403
    by the consumer's service-error decorator) instead of writing rows the
    user has no path to reach."""
    from app.core.modules import is_module_enabled_async

    if not await is_module_enabled_async(db, org_id, 'shopping_lists'):
        raise PermissionError(
            get_error_message('shopping_lists_module_disabled', get_current_lang())
        )


def _stored_quantity(quantity: Decimal) -> Decimal:
    """The value a line stores for *quantity*, or the keyed refusal.

    The one guard every door of this API writes a quantity through: the
    column is numeric(12, 3), so the value is quantized first, a zero is
    refused with the same key as the CRUD door's, and a value past what the
    column holds answers with a sentence instead of the driver's overflow.
    """
    from app.core.exceptions import ServiceRejectionError
    from app.i18n.service import stated_quantity
    from app.schemas.validators import QUANTITY_MAX, QUANTITY_STEP, quantize_quantity

    stored = quantize_quantity(quantity)
    if stored is None or stored <= 0:
        raise ServiceRejectionError(
            'shopping_list_item_quantity_rounds_to_zero',
            quantity=stated_quantity(stored if stored is not None else quantity),
            smallest=stated_quantity(QUANTITY_STEP),
        )
    if stored > QUANTITY_MAX:
        raise ServiceRejectionError(
            'shopping_list_item_quantity_above_ceiling',
            quantity=stated_quantity(stored),
            ceiling=stated_quantity(QUANTITY_MAX),
        )
    return Decimal(stored)


async def _cover_async(
    db: AsyncSession,
    need: ShoppingListItemCreateDTO,
    lines: list[ShoppingListItemDTO],
    org_id: UUID,
) -> Decimal:
    """What *lines* ask for, stated in *need*'s unit.

    A line in the need's unit counts as it stands, and one in another unit of
    the same measure counts converted: 500 g of plums is half a kilogram, not
    500 of them. A line whose unit does not convert into the need's (pieces
    against kilograms, or a unit named on one side only) says nothing about
    how much of the need it covers, so it counts for nothing.
    """
    from app.core.public_api import core_api

    cover = Decimal(0)
    units: dict[UUID, UomDTO | None] = {}
    for line in lines:
        if line.uom_id == need.uom_id:
            cover += line.quantity
        elif line.uom_id is not None and need.uom_id is not None:
            for uom_id in (line.uom_id, need.uom_id):
                if uom_id not in units:
                    units[uom_id] = await core_api.uoms.get_async(db, uom_id, org_id)
            converted, comparable = core_api.uoms.convert_quantity(
                line.quantity, units[line.uom_id], units[need.uom_id]
            )
            if comparable:
                cover += converted
    return cover


class ShoppingListsAPI:
    """Public API for shopping list operations.

    Provides a stable interface for other modules (e.g., recipes) to create
    shopping lists and add items without importing module internals directly.
    """

    async def create_shopping_list_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        created_by: UUID,
        name: str | None,
        lang: Language = 'en',
    ) -> ShoppingListDTO:
        """Async: create a new shopping list with optional auto-generated name.

        Delegates to _list_crud.create_shopping_list — the duplicated
        name-generation copy here used a naive today_start (bug: naive vs
        the timezone-aware created_at column); the shared path computes it
        in UTC.
        """
        await _require_module_enabled(db, org_id)
        from ._list_crud import create_shopping_list

        shopping_list = await create_shopping_list(db, org_id, created_by, name, lang)
        return ShoppingListDTO.model_validate(shopping_list)

    async def active_list_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        created_by: UUID,
        lang: Language = 'en',
    ) -> ShoppingListDTO:
        """The list things go on now: the newest active one, made if there is none.

        The server side of the interface's "put it on the shopping list" — the
        list the reader is already filling, not a new one per click.
        """
        await _require_module_enabled(db, org_id)
        from app.modules.shopping_lists.models import ShoppingList, ShoppingListStatus

        newest = (
            await db.scalars(
                select(ShoppingList)
                .where(
                    ShoppingList.organization_id == org_id,
                    ShoppingList.status == ShoppingListStatus.ACTIVE.value,
                )
                .order_by(ShoppingList.created_at.desc())
                .limit(1)
            )
        ).first()
        if newest is not None:
            return ShoppingListDTO.model_validate(newest)
        return await self.create_shopping_list_async(db, org_id, created_by, None, lang)

    async def add_items_async(
        self,
        db: AsyncSession,
        list_id: UUID,
        items: list[ShoppingListItemCreateDTO],
        org_id: UUID,
    ) -> list[ShoppingListItemDTO]:
        """Async: add multiple items to a shopping list of *org_id*.

        ``org_id`` is not a convenience: the method is addressed by ``list_id``
        within the organization, so whether the list belongs to the caller is
        not the caller's word. Both callers in the tree happen to check — which
        is what a confused deputy looks like right up until the third one is
        written. A list that is not this organization's, or not there at all,
        is refused before any row is inserted that points at nothing.

        Quantities are guarded here, at the door — not borrowed from the
        consumers. The contract DTO's only bound is ``gt=0`` and this method
        builds rows directly, bypassing both places the protection lives
        today (the quantizing validators on ``ShoppingListItemCreate`` and
        the zero refusal in ``bulk_add_items``); both of today's callers
        quantize before they call, which is a guard that holds right up
        until the third caller does not. The column is numeric(12, 3) and
        rounds silently, so a quantity below its own first digit is a stored
        zero no read schema accepts — the list stops opening and nothing in
        the interface can undo it. Quantize here, refuse the zero the
        rounding produces, and answer the whole call, not the remainder
        after the first offender.

        The response is read back from the rows after the flush, not
        validated from the objects built before it: a numeric column rounds
        silently (quantity at three places, estimated_price at two), and
        ``db.refresh(item, ['category'])`` answered only the relationship.
        """
        from app.core.exceptions import ServiceRejectionError

        await self._writable_list_or_refuse_async(db, list_id, org_id)

        from app.core.public_api import core_api

        uom_ids = {item_in.uom_id for item_in in items if item_in.uom_id is not None}
        if uom_ids:
            found = await core_api.uoms.existing_ids_async(db, uom_ids, org_id)
            missing = uom_ids - found
            if missing:
                raise ServiceRejectionError(
                    'shopping_list_item_uom_unknown',
                    uom_id=str(next(iter(missing))),
                )

        # The product references get the same answer the CRUD door gives:
        # an id no visible row answers is a foreign-key 500 at the INSERT,
        # refused here as a keyed rejection instead — one batched question
        # per reference family, scoped to what the organization can see.
        item_ids = {i.item_id for i in items if i.item_id is not None}
        if item_ids:
            found = await core_api.items.existing_ids_async(db, org_id, item_ids)
            missing = item_ids - found
            if missing:
                raise ServiceRejectionError(
                    'shopping_list_item_item_unknown',
                    item_id=str(next(iter(missing))),
                )
        category_ids = {i.category_id for i in items if i.category_id is not None}
        if category_ids:
            found = await core_api.categories.existing_ids_async(
                db, org_id, category_ids
            )
            missing = category_ids - found
            if missing:
                raise ServiceRejectionError(
                    'shopping_list_item_category_unknown',
                    category_id=str(next(iter(missing))),
                )
        template_ids = {i.template_id for i in items if i.template_id is not None}
        if template_ids:
            found_templates = await core_api.product_templates.get_many_async(
                db, org_id, list(template_ids)
            )
            missing = template_ids - set(found_templates)
            if missing:
                raise ServiceRejectionError(
                    'shopping_list_item_template_unknown',
                    template_id=str(next(iter(missing))),
                )

        # The twin of _item_crud's zero refusal — same key, same answer,
        # held at the door this CRUD path never sees.
        stored_quantities = [_stored_quantity(item_in.quantity) for item_in in items]

        created_items = []
        for item_in, stored in zip(items, stored_quantities, strict=True):
            item = ShoppingListItem(
                shopping_list_id=list_id,
                item_id=item_in.item_id,
                category_id=item_in.category_id,
                template_id=item_in.template_id,
                name=item_in.name,
                quantity=stored,
                uom_id=item_in.uom_id,
                notes=item_in.notes,
                note_data=item_in.note_data,
                estimated_price=item_in.estimated_price,
                priority=item_in.priority or 0,
                source=item_in.source or 'manual',
            )
            db.add(item)
            created_items.append(item)
        await db.flush()
        for item in created_items:
            await db.refresh(item, ['quantity', 'estimated_price', 'category'])
        return [ShoppingListItemDTO.model_validate(i) for i in created_items]

    async def raise_item_quantity_async(
        self,
        db: AsyncSession,
        list_id: UUID,
        item_id: UUID,
        quantity: Decimal,
        org_id: UUID,
        *,
        notes: str | None = None,
        note_data: dict[str, Any] | None = None,
    ) -> bool:
        """Async: raise an open line of a list of *org_id* to *quantity*.

        For a caller that keeps a line in step with a need that grew (the
        meal plan's refresh, a production run's shortage). A line already
        ticked off is bought and is left alone, and a quantity at or below
        the line's own is not a raise — the line is never lowered. The same
        door guard as ``add_items_async``: the stored value is quantized and
        a zero or an overflow is refused with the same keys, and so is a list
        that is completed or archived (``shopping_list_not_writable``).

        ``notes`` and ``note_data`` replace the line's own when given: they
        describe the need the line was made from, which differs from the
        quantity it asks for. Returns whether the line was raised.
        """
        await self._writable_list_or_refuse_async(db, list_id, org_id)

        stored = _stored_quantity(quantity)
        item = await db.scalar(
            select(ShoppingListItem)
            .where(
                ShoppingListItem.id == item_id,
                ShoppingListItem.shopping_list_id == list_id,
                ShoppingListItem.is_purchased.is_(False),
            )
            .with_for_update(of=ShoppingListItem)
        )
        if item is None or stored <= item.quantity:
            return False
        item.quantity = stored
        if notes is not None:
            item.notes = notes
        if note_data is not None:
            item.note_data = note_data
        await db.flush()
        return True

    async def set_item_quantity_async(
        self,
        db: AsyncSession,
        list_id: UUID,
        item_id: UUID,
        quantity: Decimal,
        org_id: UUID,
        *,
        notes: str | None = None,
        note_data: dict[str, object] | None = None,
    ) -> bool:
        """Async: set an open line of a list of *org_id* to *quantity*.

        For a caller that keeps a recipe's line equal to what is short now:
        the quantity may grow or shrink. A line already ticked off is bought
        and is left alone. The same door guard as ``add_items_async``: the
        stored value is quantized and a zero or an overflow is refused with
        the same keys, and so is a list that is completed or archived
        (``shopping_list_not_writable``).

        ``notes`` and ``note_data`` replace the line's own when given: they
        describe the need the line now stands for. Returns whether an open
        line was set.
        """
        await self._writable_list_or_refuse_async(db, list_id, org_id)

        stored = _stored_quantity(quantity)
        item = await db.scalar(
            select(ShoppingListItem)
            .where(
                ShoppingListItem.id == item_id,
                ShoppingListItem.shopping_list_id == list_id,
                ShoppingListItem.is_purchased.is_(False),
            )
            .with_for_update(of=ShoppingListItem)
        )
        if item is None:
            return False
        item.quantity = stored
        if notes is not None:
            item.notes = notes
        if note_data is not None:
            item.note_data = note_data
        await db.flush()
        return True

    async def delete_open_item_async(
        self,
        db: AsyncSession,
        list_id: UUID,
        item_id: UUID,
        org_id: UUID,
    ) -> bool:
        """Async: remove an open line of a list of *org_id*.

        A line already ticked off is bought history and is left alone. The
        list must be open to writes, through the same guard as the other
        write doors. Returns whether a line was removed.
        """
        await self._writable_list_or_refuse_async(db, list_id, org_id)
        item = await db.scalar(
            select(ShoppingListItem)
            .where(
                ShoppingListItem.id == item_id,
                ShoppingListItem.shopping_list_id == list_id,
                ShoppingListItem.is_purchased.is_(False),
            )
            .with_for_update(of=ShoppingListItem)
        )
        if item is None:
            return False
        await db.delete(item)
        await db.flush()
        return True

    async def top_up_async(
        self,
        db: AsyncSession,
        list_id: UUID,
        need: ShoppingListItemCreateDTO,
        lines: list[ShoppingListItemDTO],
        org_id: UUID,
    ) -> ShoppingListItemCreateDTO | None:
        """Async: make a list ask for *need* in total, given the *lines* it has.

        *lines* are the list's lines for the same goods (bought ones too);
        what the list asks for is their sum in *need*'s unit — a line in
        another unit counts converted, or not at all when its unit does not
        convert (``_cover_async``). A bought line counts as cover:
        nothing links a bought line to stock, so there is no telling whether
        the goods were put on the shelf, and counting them once is the safe
        side. When *need* exceeds the sum, the open line the same source
        wrote in *need*'s unit is raised by the difference (and takes
        *need*'s notes, which describe the quantity it now asks for), or a
        new line is written when there is none. Nothing is written when the
        list already covers the need — a line is never lowered. Returns the
        line as it now stands, or None when nothing changed.
        """
        from app.core.public_api import core_api

        # Up to the store's step: a converted line leaves a remainder finer
        # than the column keeps, and the nearest step could ask for less than
        # the need, or for a zero the door refuses.
        shortfall = core_api.uoms.round_up(
            need.quantity - await _cover_async(db, need, lines, org_id), None
        )
        if shortfall <= 0:
            return None
        open_line = next(
            (
                line
                for line in lines
                if not line.is_purchased
                and line.source == need.source
                and line.uom_id == need.uom_id
            ),
            None,
        )
        if open_line is None:
            written = need.model_copy(update={'quantity': shortfall})
            await self.add_items_async(db, list_id, [written], org_id)
            return written
        raised = open_line.quantity + shortfall
        if not await self.raise_item_quantity_async(
            db,
            list_id,
            open_line.id,
            raised,
            org_id,
            notes=need.notes,
            note_data=need.note_data,
        ):
            return None
        return need.model_copy(update={'quantity': raised})

    async def _writable_list_or_refuse_async(
        self, db: AsyncSession, list_id: UUID, org_id: UUID
    ) -> ShoppingList:
        """The caller's list, when it is open to writes: every write door asks here.

        The list's own endpoints freeze a completed or archived list; these
        doors serve the recipe card, the meal plan and production runs, and
        must not write onto a list the reader has already finished — a new
        line through ``add_items_async``, a raised quantity through
        ``raise_item_quantity_async`` (and so through ``top_up_async``).
        """
        from app.core.exceptions import ServiceRejectionError
        from app.modules.shopping_lists.models import ShoppingListStatus

        shopping_list = await self._own_list_or_404_async(db, list_id, org_id)
        await _require_module_enabled(db, org_id)
        if shopping_list.status != ShoppingListStatus.ACTIVE.value:
            raise ServiceRejectionError('shopping_list_not_writable')
        return shopping_list

    async def _own_list_or_404_async(
        self, db: AsyncSession, list_id: UUID, org_id: UUID
    ) -> ShoppingList:
        """The one place this API decides a list is the caller's to touch."""
        from app.core.exceptions import NotFoundException
        from app.modules.shopping_lists.models import ShoppingList

        result = await db.scalars(
            select(ShoppingList).where(
                ShoppingList.id == list_id,
                ShoppingList.organization_id == org_id,
            )
        )
        shopping_list = result.first()
        if shopping_list is None:
            raise NotFoundException('shopping_list')
        return shopping_list

    async def get_list_items_async(
        self,
        db: AsyncSession,
        list_id: UUID,
        org_id: UUID,
    ) -> list[ShoppingListItemDTO]:
        """Async: return all items of a shopping list (checked and unchecked)."""
        await self._own_list_or_404_async(db, list_id, org_id)

        result = await db.scalars(
            select(ShoppingListItem)
            .where(ShoppingListItem.shopping_list_id == list_id)
            .order_by(*ShoppingListItem.in_list_order())
        )
        return [ShoppingListItemDTO.model_validate(i) for i in result.all()]

    async def open_lines_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        *,
        exclude_list_id: UUID,
    ) -> list[tuple[ShoppingListDTO, ShoppingListItemDTO]]:
        """Async: the lines still to buy on the organization's active lists.

        A line already ticked off is bought and asks for nothing,
        and a completed or archived list is not one anyone shops from. The
        list being written to is left out by *exclude_list_id*, so a caller
        comparing its own lines against "the other lists" does not meet
        itself.
        """
        from app.modules.shopping_lists.models import (
            ShoppingList,
            ShoppingListItem,
            ShoppingListStatus,
        )

        query = (
            select(ShoppingList, ShoppingListItem)
            .join(
                ShoppingListItem, ShoppingListItem.shopping_list_id == ShoppingList.id
            )
            .where(
                ShoppingList.organization_id == org_id,
                ShoppingList.id != exclude_list_id,
                ShoppingList.status == ShoppingListStatus.ACTIVE.value,
                ShoppingListItem.is_purchased.is_(False),
            )
            .order_by(ShoppingList.created_at, ShoppingListItem.name)
        )
        rows = (await db.execute(query)).all()
        return [
            (
                ShoppingListDTO.model_validate(shopping_list),
                ShoppingListItemDTO.model_validate(item),
            )
            for shopping_list, item in rows
        ]

    async def get_shopping_list_async(
        self,
        db: AsyncSession,
        list_id: UUID,
        org_id: UUID,
    ) -> ShoppingListDTO | None:
        """Async: get a shopping list by ID, scoped to organization."""
        from app.modules.shopping_lists.models import ShoppingList

        result = await db.scalars(
            select(ShoppingList).where(
                ShoppingList.id == list_id,
                ShoppingList.organization_id == org_id,
            )
        )
        shopping_list = result.first()
        if shopping_list is None:
            return None
        return ShoppingListDTO.model_validate(shopping_list)


shopping_lists_api = ShoppingListsAPI()

__all__ = ['shopping_lists_api']
