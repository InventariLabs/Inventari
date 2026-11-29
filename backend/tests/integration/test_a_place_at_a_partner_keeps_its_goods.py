"""Goods at a partner stay in stock, and no draw that names no place takes them.

A place can name the partner it stands at — a café selling the
organization's jars, a gallery, a client's site. What stands there, and on
every place below it, is still the organization's stock: it is counted on
the stock list, in its quantity, and valued. What it is not is free for
someone else: a draw that names no place — a reservation or a dispatch with
no source, a production run, the picking suggestion — passes over it, and
the stock list offers none of it as available. A draw that names the
partner's place still reaches it: that is how goods come back, and how the
partner's own sales leave.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.services._stock_draw import plan_draw_async
from app.services._stock_quant_query import (
    find_best_pick_group_for_picking_async,
    list_quants_async,
)
from app.services._stock_reservation import reserve_for_document_async
from app.services.stock_quants_service import list_rows_for_org_async
from tests.integration._shelf import put_on_shelf, shelf_keeper

pytestmark = pytest.mark.asyncio


class _Maker:
    org: Organization
    keeper: UserContextDTO
    home: StorageLocation
    cafe: StorageLocation
    cafe_counter: StorageLocation
    jam: ProductTemplate
    cafe_partner: Partner


@pytest.fixture
async def maker(real_async_db_session: AsyncSession) -> _Maker:
    """Jam: 7 at the café's place, 3 on its counter below it, then 5 on the home shelf."""
    db = real_async_db_session
    m = _Maker()
    m.org = Organization(name=f'Maker {uuid4().hex[:6]}', enabled_modules=['core'])
    db.add(m.org)
    await db.flush()
    m.keeper = await shelf_keeper(db, m.org.id)
    m.cafe_partner = Partner(organization_id=m.org.id, name='Lipowa', type='CUSTOMER')
    m.jam = ProductTemplate(name='Plum jam', organization_id=m.org.id)
    db.add_all([m.cafe_partner, m.jam])
    await db.flush()
    m.home = StorageLocation(
        name='Shelf A', organization_id=m.org.id, created_by=m.keeper.id
    )
    m.cafe = StorageLocation(
        name='Café Lipowa',
        organization_id=m.org.id,
        created_by=m.keeper.id,
        partner_id=m.cafe_partner.id,
    )
    db.add_all([m.home, m.cafe])
    await db.flush()
    m.cafe_counter = StorageLocation(
        name='Counter',
        organization_id=m.org.id,
        created_by=m.keeper.id,
        parent_id=m.cafe.id,
    )
    db.add(m.cafe_counter)
    await db.flush()
    # The partner's goods are the oldest, so a draw or a picker that did not
    # pass over them would reach them first.
    for shelf, quantity in ((m.cafe, 7), (m.cafe_counter, 3), (m.home, 5)):
        await put_on_shelf(db, m.keeper, m.jam, shelf.id, quantity)
    return m


async def test_a_draw_naming_no_place_passes_over_the_partners_places(
    real_async_db_session: AsyncSession, maker: _Maker
) -> None:
    plan = await plan_draw_async(
        real_async_db_session, maker.org.id, maker.jam.id, None, None
    )

    assert plan.free == Decimal('5')
    assert {draw.storage_location_id for draw in plan.draws} == {maker.home.id}


async def test_a_draw_naming_the_partners_place_takes_from_it(
    real_async_db_session: AsyncSession, maker: _Maker
) -> None:
    plan = await plan_draw_async(
        real_async_db_session, maker.org.id, maker.jam.id, maker.cafe.id, None
    )

    assert plan.free == Decimal('7')


async def test_a_reservation_naming_no_place_cannot_hold_the_partners_goods(
    real_async_db_session: AsyncSession, maker: _Maker
) -> None:
    result = await reserve_for_document_async(
        real_async_db_session,
        maker.org.id,
        maker.jam.id,
        None,
        Decimal('6'),
        document_id=uuid4(),
    )

    assert result.success is False
    assert result.unreserved_quantity == Decimal('1')


async def test_picking_is_not_sent_to_a_place_at_a_partner(
    real_async_db_session: AsyncSession, maker: _Maker
) -> None:
    group = await find_best_pick_group_for_picking_async(
        real_async_db_session, maker.org.id, maker.jam.id
    )

    assert group is not None
    assert group.location_id == maker.home.id


async def test_the_stock_list_counts_the_partners_goods_and_offers_none(
    real_async_db_session: AsyncSession, maker: _Maker
) -> None:
    rows, _total = await list_rows_for_org_async(
        real_async_db_session, maker.org.id, product_template_id=maker.jam.id
    )
    by_place = {row.location_id: row for row in rows}

    assert by_place[maker.cafe.id].quantity == Decimal('7')
    assert by_place[maker.cafe.id].available_quantity == Decimal('0')
    assert by_place[maker.cafe.id].at_partner_name == 'Lipowa'
    assert by_place[maker.cafe_counter.id].available_quantity == Decimal('0')
    assert by_place[maker.cafe_counter.id].at_partner_name == 'Lipowa'
    assert by_place[maker.home.id].available_quantity == Decimal('5')
    assert by_place[maker.home.id].at_partner_name is None


async def test_what_can_be_drawn_leaves_the_partners_goods_out_unless_asked_by_place(
    real_async_db_session: AsyncSession, maker: _Maker
) -> None:
    db = real_async_db_session
    everything = await list_quants_async(db, maker.org.id, maker.jam.id)
    drawable = await list_quants_async(
        db, maker.org.id, maker.jam.id, drawable_only=True
    )
    at_the_cafe = await list_quants_async(
        db,
        maker.org.id,
        maker.jam.id,
        storage_location_id=maker.cafe.id,
        drawable_only=True,
    )

    assert sum(q.quantity for q in everything) == Decimal('15')
    assert sum(q.quantity for q in drawable) == Decimal('5')
    assert sum(q.quantity for q in at_the_cafe) == Decimal('7')
