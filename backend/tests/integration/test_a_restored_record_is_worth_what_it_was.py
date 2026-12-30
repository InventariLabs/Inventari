"""A record deleted and restored is worth what it was worth before.

A deletion takes the record's stock off the books together with its cost. The
restore brings the same quantity back, so it has to bring the same cost back
too: priced at the product's average, stock whose only priced goods were the
deleted ones would come back worth nothing.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.models.item import Item
from app.models.item_history import ItemAction, ItemHistory
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_move import StockMove
from app.models.stock_valuation_layer import CostBasis, StockValuationLayer
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.services.items import delete_item, restore_item
from app.services.items._stock_quant import apply_quantity_change_async
from app.services.valuation_service import ValuationService
from tests.integration._shelf import put_on_shelf

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]

#: An expiry date of its own puts a receipt on a second record.
_DATED = date(2020, 6, 1)


class _Books:
    """One product of one organization, and what its books say about it."""

    def __init__(
        self,
        db: AsyncSession,
        org: Organization,
        user: User,
        shelf: StorageLocation,
        template: ProductTemplate,
    ) -> None:
        self.db = db
        self.org = org
        self.user = UserContextDTO(id=user.id, organization_id=org.id, role='admin')
        self.shelf = shelf
        self.template = template

    async def receive(
        self,
        quantity: str,
        price: str | None = None,
        *,
        expires: date | None = None,
    ) -> Item:
        return await put_on_shelf(
            self.db,
            self.user,
            self.template,
            self.shelf.id,
            quantity,
            purchase_price=price,
            expiry_date=expires,
        )

    async def add(self, item: Item, quantity: str, price: str | None) -> None:
        """More of *item*, from a receipt of its own."""
        await apply_quantity_change_async(
            self.db,
            item,
            item.quantity + Decimal(quantity),
            unit_cost=Decimal(price) if price is not None else None,
            sync_valuation=price is not None,
        )
        if price is None:
            await ValuationService.record_receipt_by_id_async(
                self.db,
                self.org.id,
                self.template.id,
                Decimal(quantity),
                None,
                unpriced_stays_unknown=True,
                item_id=item.id,
            )

    async def delete_and_restore(self, item: Item) -> None:
        await self.delete(item)
        await self.restore(item)

    async def delete(self, item: Item) -> None:
        await delete_item(self.db, item, self.user, reason='mistake')
        await self.db.flush()

    async def restore(self, item: Item) -> None:
        await restore_item(self.db, item, self.user)
        await self.db.flush()

    async def layers(self) -> list[StockValuationLayer]:
        """The open cost layers, oldest first."""
        return list(
            await self.db.scalars(
                select(StockValuationLayer)
                .where(
                    StockValuationLayer.product_template_id == self.template.id,
                    StockValuationLayer.direction == 'IN',
                    StockValuationLayer.remaining_qty > 0,
                )
                .order_by(StockValuationLayer.created_at)
            )
        )

    async def hold(self, quantity: str, value: str) -> None:
        """Records, journal and layers all hold *quantity*, worth *value*."""
        held = sum(
            await self.db.scalars(
                select(Item.quantity).where(
                    Item.template_id == self.template.id, Item.is_deleted.is_(False)
                )
            )
        )
        moves = await self.db.scalars(
            select(StockMove).where(StockMove.product_template_id == self.template.id)
        )
        journal = sum(
            move.quantity * ((move.to_location_id is not None) or -1) for move in moves
        )
        layers = await self.layers()
        covered = sum(layer.remaining_qty for layer in layers)
        assert (held, journal, covered) == (Decimal(quantity),) * 3
        assert sum(x.remaining_qty * x.unit_cost for x in layers) == Decimal(value)


@pytest.fixture
def books(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
    async_test_storage_location: StorageLocation,
) -> Callable[..., Awaitable[_Books]]:
    async def _open(unit: str = 'pcs') -> _Books:
        db = real_async_db_session
        async_test_household.currency = 'USD'
        template = ProductTemplate(
            organization_id=async_test_household.id,
            name=f'Screws {uuid4().hex[:8]}',
            sku=f'SCREW-{uuid4().hex[:8]}',
            uom_id=await db.scalar(
                text('SELECT id FROM uoms WHERE symbol = :unit'), {'unit': unit}
            ),
        )
        db.add(template)
        await db.flush()
        return _Books(
            db,
            async_test_household,
            async_test_user,
            async_test_storage_location,
            template,
        )

    return _open


type _Open = Callable[..., Awaitable[_Books]]


@pytest.mark.parametrize(
    ('unit', 'quantity', 'price', 'value'),
    [
        ('pcs', '5', '2.00', '10'),
        ('kg', '2.5', '2.00', '5'),
        ('g', '5', '0.0234', '0.117'),
    ],
)
async def test_one_receipt(
    books: _Open, unit: str, quantity: str, price: str, value: str
) -> None:
    shelf = await books(unit)
    item = await shelf.receive(quantity, price)

    await shelf.delete(item)
    await shelf.hold('0', '0')
    await shelf.restore(item)

    await shelf.hold(quantity, value)
    [layer] = await shelf.layers()
    # Put back, not bought again, and on the record it came from.
    assert (layer.item_id, layer.internal) == (item.id, True)


async def test_again_and_again(books: _Open) -> None:
    shelf = await books()
    item = await shelf.receive('5', '2.00')

    for _ in range(3):
        await shelf.delete_and_restore(item)

    await shelf.hold('5', '10')


async def test_receipts_at_several_prices(books: _Open) -> None:
    shelf = await books()
    item = await shelf.receive('5', '2.00')
    await shelf.add(item, '3', '4.00')
    await shelf.hold('8', '22')

    await shelf.delete_and_restore(item)

    await shelf.hold('8', '22')


async def test_beside_another_record_at_another_price(books: _Open) -> None:
    """What comes back is what left, not the average of what stayed."""
    shelf = await books()
    item = await shelf.receive('5', '2.00')
    await shelf.receive('5', '10.00', expires=_DATED)
    await shelf.hold('10', '60')

    await shelf.delete(item)
    await shelf.hold('5', '50')
    await shelf.restore(item)

    await shelf.hold('10', '60')


async def test_goods_that_cost_nothing_come_back_free(books: _Open) -> None:
    shelf = await books()
    item = await shelf.receive('5', '2.00')
    [free] = await shelf.layers()
    free.unit_cost = free.total_value = Decimal('0')
    await shelf.receive('5', '10.00', expires=_DATED)

    await shelf.delete_and_restore(item)

    await shelf.hold('10', '50')


async def test_partly_unpriced_stock_keeps_the_price_it_had(books: _Open) -> None:
    shelf = await books()
    item = await shelf.receive('5', '2.00')
    await shelf.add(item, '3', None)
    await shelf.hold('8', '10')

    await shelf.delete_and_restore(item)

    await shelf.hold('8', '10')
    assert sorted(
        (layer.remaining_qty, layer.cost_basis) for layer in await shelf.layers()
    ) == [(3, CostBasis.UNKNOWN), (5, CostBasis.STATED)]


async def test_stock_priced_in_another_currency_keeps_it(books: _Open) -> None:
    """Received before the organization changed what it keeps its books in."""
    shelf = await books()
    item = await shelf.receive('5', '2.00')
    [layer] = await shelf.layers()
    layer.currency = 'EUR'

    await shelf.delete_and_restore(item)

    await shelf.hold('5', '10')
    assert [layer.currency for layer in await shelf.layers()] == ['EUR']


async def test_stock_the_cost_history_did_not_cover_comes_back_unpriced(
    books: _Open,
) -> None:
    shelf = await books()
    item = await shelf.receive('5', '2.00')
    [layer] = await shelf.layers()
    layer.remaining_qty = Decimal('3')

    await shelf.delete_and_restore(item)

    await shelf.hold('5', '6')


async def test_a_cost_that_arrived_after_the_deletion_stays_with_what_was_left(
    books: _Open,
) -> None:
    """The layer kept a part, and a later cost went on that part alone."""
    shelf = await books()
    item = await shelf.receive('5', '2.00')
    other = await shelf.receive('5', expires=_DATED)
    first, second = await shelf.layers()
    first.remaining_qty = Decimal('3')
    second.unit_cost, second.cost_basis = Decimal('0'), CostBasis.UNKNOWN
    # Five leave: three at 2.00, two of the unpriced.
    await shelf.delete(item)
    await ValuationService.add_value_to_layer_async(
        shelf.db, shelf.org.id, second.id, Decimal('25')
    )
    left = sum(x.remaining_qty * x.unit_cost for x in await shelf.layers())
    assert left > 0

    await shelf.restore(item)

    restored = [x for x in await shelf.layers() if x.id != second.id]
    assert sum(x.remaining_qty * x.unit_cost for x in restored) == 6
    assert sum(x.remaining_qty for x in restored) == 5
    assert other.quantity == 5


async def test_a_record_that_was_on_no_card(books: _Open) -> None:
    """Its deletion opens its books and closes them; nobody named a price."""
    shelf = await books()
    item = Item(
        organization_id=shelf.org.id,
        storage_location_id=shelf.shelf.id,
        name=shelf.template.name,
        uom_id=shelf.template.uom_id,
        quantity=Decimal('5'),
    )
    shelf.db.add(item)
    await shelf.db.flush()

    await shelf.delete(item)
    assert item.template_id == shelf.template.id
    await shelf.hold('0', '0')
    await shelf.restore(item)

    await shelf.hold('5', '0')


async def test_a_deletion_that_kept_no_layers_is_restored_at_the_going_rate(
    books: _Open,
) -> None:
    shelf = await books()
    item = await shelf.receive('5', '2.00')
    await shelf.add(item, '3', None)
    await shelf.receive('5', '10.00', expires=_DATED)
    await shelf.delete(item)
    entry = await shelf.db.scalar(
        select(ItemHistory).where(
            ItemHistory.item_id == item.id,
            ItemHistory.action == ItemAction.DELETED.value,
        )
    )
    assert entry is not None
    entry.changes = {'old_quantity': entry.changes['old_quantity']}
    await shelf.db.flush()

    await shelf.restore(item)

    await shelf.hold('13', '130')


async def test_the_history_names_no_cost(books: _Open) -> None:
    """Those who read a record's history need not be allowed to see its cost."""
    shelf = await books()
    item = await shelf.receive('5', '2.00')
    await shelf.add(item, '3', None)
    await shelf.delete(item)

    [changes] = await shelf.db.scalars(
        select(ItemHistory.changes).where(
            ItemHistory.item_id == item.id,
            ItemHistory.action == ItemAction.DELETED.value,
        )
    )

    drained = changes['drained_layers']
    assert [set(layer) for layer in drained] == [{'layer_id', 'quantity'}] * 2
    assert [Decimal(layer['quantity']) for layer in drained] == [5, 3]
