"""The same write sent several times at the same moment does its work once.

A double click, a retry after a lost answer, two people pressing the same button.
Each request here runs on a connection and a transaction of its own, the way the
server runs them, so what one reads is only what the others have committed.

A write that only reads before it writes is held by a lock and the later requests
answer as they would one after the other. A write a unique key guards is replayed
when it loses (``app.core.db_retry``), and answers the same way.
"""

from __future__ import annotations

import asyncio
import datetime
import uuid
from decimal import Decimal
from typing import Any

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.label_pool import LabelPool
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.stock_anchor import StockAnchor
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.uom import Uom
from app.models.user import RegistrationRequest, User
from app.modules.equipment.models import EquipmentAssignment
from app.modules.purchase_orders.models import PurchaseOrder, PurchaseOrderLine
from app.modules.recipes.models import MealPlan
from app.modules.rentals.models import RentalTerms
from app.modules.shopping_lists.models import ShoppingList, ShoppingListItem
from app.modules.warehouse.models import (
    PutawayCapacity,
    PutawayHomeSilenced,
    PutawayLocationSetting,
)

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]

API = '/api/v1'
AT_ONCE = 4


async def _at_once(
    client: AsyncClient,
    method: str,
    path: str,
    headers: dict[str, str],
    body: dict[str, Any] | None = None,
) -> list[Response]:
    return list(
        await asyncio.gather(
            *(
                client.request(method, f'{API}{path}', json=body, headers=headers)
                for _ in range(AT_ONCE)
            )
        )
    )


async def _all_waiting(db: Session, requests: asyncio.Task[list[Response]]) -> None:
    """Until every request waits for a lock, or one of them did not have to."""
    waiting = text(
        'SELECT count(*) FROM pg_stat_activity '
        "WHERE datname = current_database() AND wait_event_type = 'Lock'"
    )
    async with asyncio.timeout(30):
        while not requests.done() and (db.scalar(waiting) or 0) < AT_ONCE:
            # The view is a snapshot per transaction.
            db.execute(text('SELECT pg_stat_clear_snapshot()'))
            await asyncio.sleep(0.02)


def _statuses(answers: list[Response]) -> list[int]:
    return sorted(answer.status_code for answer in answers)


def _count(db: Session, model: Any, *where: Any) -> int:
    db.rollback()
    return db.scalar(select(func.count()).select_from(model).where(*where)) or 0


def _kept(db: Session, *rows: Any) -> None:
    db.add_all(rows)
    db.commit()


def _product(db: Session, org: Organization, **fields: Any) -> ProductTemplate:
    product = ProductTemplate(
        organization_id=org.id,
        name=fields.pop('name', 'Flour'),
        sku=uuid.uuid4().hex[:12],
        uom_id=db.scalar(select(Uom.id).where(Uom.symbol == 'pcs')),
        **fields,
    )
    _kept(db, product)
    return product


def _shelf(db: Session, user: User, name: str = 'Shelf') -> StorageLocation:
    shelf = StorageLocation(
        organization_id=user.organization_id, created_by=user.id, name=name
    )
    _kept(db, shelf)
    return shelf


class TestCheckThenWriteRunsOnce:
    async def test_draft_orders_from_low_stock_order_the_shortage_once(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        test_household: Organization,
        test_user: User,
        auth_headers: dict[str, str],
    ) -> None:
        product = _product(db_session, test_household)
        shelf = _shelf(db_session, test_user)
        supplier = Partner(
            organization_id=test_household.id,
            name='Mill',
            type='SUPPLIER',
            created_by=test_user.id,
        )
        _kept(db_session, supplier)
        rule = await real_async_client.post(
            f'{API}/purchase-orders/reorder-rules',
            headers=auth_headers,
            json={
                'product_template_id': str(product.id),
                'location_id': str(shelf.id),
                'min_quantity': 5,
                'max_quantity': 17,
                'preferred_partner_id': str(supplier.id),
            },
        )
        assert rule.status_code == 201, rule.text

        answers = await _at_once(
            real_async_client,
            'POST',
            '/purchase-orders/replenishment/draft-pos',
            auth_headers,
            {'reorder_rule_ids': [rule.json()['id']]},
        )

        assert all(answer.is_success for answer in answers), _statuses(answers)
        assert _count(db_session, PurchaseOrder) == 1
        assert db_session.scalar(
            select(func.sum(PurchaseOrderLine.quantity_ordered))
        ) == Decimal(17)
        skipped = [s['reason'] for a in answers for s in a.json()['skipped']]
        assert skipped == ['already_on_order'] * (AT_ONCE - 1)

    async def test_a_shopping_list_converts_into_one_order(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        test_household: Organization,
        test_user: User,
        auth_headers: dict[str, str],
    ) -> None:
        product = _product(db_session, test_household)
        shopping_list = ShoppingList(
            organization_id=test_household.id, name='Week', created_by=test_user.id
        )
        _kept(db_session, shopping_list)
        _kept(
            db_session,
            ShoppingListItem(
                shopping_list_id=shopping_list.id,
                template_id=product.id,
                name='Flour',
                quantity=Decimal(2),
            ),
        )

        answers = await _at_once(
            real_async_client,
            'POST',
            f'/shopping-lists/{shopping_list.id}/convert-to-po',
            auth_headers,
            {},
        )

        assert _statuses(answers) == [201, 400, 400, 400]
        assert _count(db_session, PurchaseOrder) == 1

    async def test_adding_all_suggestions_writes_each_line_once(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        test_household: Organization,
        test_user: User,
        auth_headers: dict[str, str],
    ) -> None:
        shelf = _shelf(db_session, test_user)
        for name in ('Flour', 'Rice', 'Salt'):
            _product(db_session, test_household, name=name, min_quantity=Decimal(5))
            record = await real_async_client.post(
                f'{API}/items',
                headers=auth_headers,
                json={'name': name, 'location_id': str(shelf.id), 'quantity': 1},
            )
            assert record.status_code == 201, record.text
        shopping_list = ShoppingList(
            organization_id=test_household.id, name='Week', created_by=test_user.id
        )
        _kept(db_session, shopping_list)

        answers = await _at_once(
            real_async_client,
            'POST',
            f'/shopping-lists/{shopping_list.id}/suggestions/add-all',
            auth_headers,
        )

        assert _statuses(answers) == [200] * AT_ONCE
        assert sorted(answer.json()['added'] for answer in answers) == [0, 0, 0, 3]
        assert _count(db_session, ShoppingListItem) == 3

    @pytest.mark.usefixtures('frozen_clock')
    async def test_a_meal_plan_makes_one_shopping_list(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        test_user: User,
        auth_headers: dict[str, str],
    ) -> None:
        grams = str(db_session.scalar(select(Uom.id).where(Uom.symbol == 'g')))
        recipe = await real_async_client.post(
            f'{API}/recipes',
            headers=auth_headers,
            json={
                'name': 'Pancakes',
                'ingredients': [
                    {'name': 'Flour', 'quantity': 200, 'uom_id': grams},
                    {'name': 'Milk', 'quantity': 300, 'uom_id': grams},
                ],
            },
        )
        assert recipe.status_code == 201, recipe.text
        today = datetime.date.today().isoformat()
        plan = await real_async_client.post(
            f'{API}/recipes/meal-plans',
            headers=auth_headers,
            json={'start_date': today, 'end_date': today},
        )
        assert plan.status_code == 201, plan.text
        entry = await real_async_client.post(
            f'{API}/recipes/meal-plans/{plan.json()["id"]}/entries',
            headers=auth_headers,
            json={'date': today, 'slot': 'DINNER', 'recipe_id': recipe.json()['id']},
        )
        assert entry.status_code == 201, entry.text

        answers = await _at_once(
            real_async_client,
            'POST',
            f'/recipes/meal-plans/{plan.json()["id"]}/generate-shopping-list',
            auth_headers,
        )

        assert _statuses(answers) == [200] * AT_ONCE
        assert _count(db_session, ShoppingList) == 1
        assert _count(db_session, ShoppingListItem) == 2
        assert _count(db_session, MealPlan, MealPlan.shopping_list_id.isnot(None)) == 1

    async def test_one_location_type_is_created_under_a_name(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        auth_headers: dict[str, str],
    ) -> None:
        answers = await _at_once(
            real_async_client,
            'POST',
            '/location-types',
            auth_headers,
            {'name': 'Cold room', 'type_code': 'cold_room'},
        )

        assert _statuses(answers) == [201, 409, 409, 409]
        assert (
            _count(db_session, StorageType, StorageType.type_code == 'COLD_ROOM') == 1
        )

    async def test_a_system_location_type_is_forked_once(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        test_household: Organization,
        auth_headers: dict[str, str],
    ) -> None:
        shared = StorageType(name='Cage', type_code='CAGE', is_system=True)
        _kept(db_session, shared)

        answers = await _at_once(
            real_async_client,
            'PUT',
            f'/location-types/{shared.id}',
            auth_headers,
            {'name': 'Our cage'},
        )

        assert _statuses(answers) == [200] * AT_ONCE
        assert (
            _count(
                db_session,
                StorageType,
                StorageType.organization_id == test_household.id,
                StorageType.type_code == 'CAGE',
            )
            == 1
        )


class TestALostUniqueKeyAnswersAsTheSecondPressWould:
    async def test_a_location_is_created_once(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        auth_headers: dict[str, str],
    ) -> None:
        answers = await _at_once(
            real_async_client,
            'POST',
            '/locations',
            auth_headers,
            {'name': 'Attic', 'short_code': 'ATTIC-1'},
        )

        assert _statuses(answers) == [201, 409, 409, 409]
        assert _count(db_session, StorageLocation, StorageLocation.name == 'Attic') == 1

    async def test_a_chain_of_locations_is_created_once(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        auth_headers: dict[str, str],
    ) -> None:
        answers = await _at_once(
            real_async_client,
            'POST',
            '/locations/hierarchy',
            auth_headers,
            {'steps': [{'name': 'Rack'}], 'short_code': 'RACK-1'},
        )

        assert _statuses(answers) == [201, 409, 409, 409]
        assert _count(db_session, StorageLocation, StorageLocation.name == 'Rack') == 1

    async def test_an_asset_is_checked_out_once(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        test_household: Organization,
        test_user: User,
        auth_headers: dict[str, str],
    ) -> None:
        shelf = _shelf(db_session, test_user)
        laptop = Item(
            organization_id=test_household.id,
            name='Laptop',
            storage_location_id=shelf.id,
            quantity=1,
            meta_data={'equipment': {'equipment_status': 'AVAILABLE'}},
        )
        _kept(db_session, laptop)

        answers = await _at_once(
            real_async_client,
            'POST',
            '/equipment/assignments',
            auth_headers,
            {'item_id': str(laptop.id), 'assigned_to_name': 'Ann'},
        )

        assert _statuses(answers) == [201, 409, 409, 409]
        assert _count(db_session, EquipmentAssignment) == 1

    async def test_two_products_are_merged_once(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        test_household: Organization,
        test_user: User,
        auth_headers: dict[str, str],
    ) -> None:
        # Stock is locked in id order: the kept product's row first, so a second
        # merge reaches the merged one's after the first has deleted it.
        first, second = sorted(uuid.uuid4() for _ in range(2))
        kept = _product(
            db_session, test_household, id=first, name='Flour', barcode='111'
        )
        gone = _product(
            db_session, test_household, id=second, name='Flour 1kg', barcode='222'
        )
        # Stock on the merged product only: the kept one has no anchor on that
        # shelf yet, and every request tries to make it.
        record = await real_async_client.post(
            f'{API}/items',
            headers=auth_headers,
            json={
                'name': gone.name,
                'location_id': str(_shelf(db_session, test_user).id),
                'quantity': 1,
            },
        )
        assert record.status_code == 201, record.text
        # Held until all of them are under way: left to chance, the first often
        # commits before the next has looked for the product.
        db_session.execute(
            select(StockAnchor.id)
            .where(StockAnchor.product_template_id == gone.id)
            .with_for_update()
        )

        requests = asyncio.create_task(
            _at_once(
                real_async_client,
                'POST',
                f'/items/product-templates/{kept.id}/merge',
                auth_headers,
                {'merged_template_id': str(gone.id)},
            )
        )
        await _all_waiting(db_session, requests)
        db_session.commit()
        answers = await requests

        assert _statuses(answers) == [200, 404, 404, 404]
        assert _count(db_session, ProductTemplate) == 1

    async def test_a_label_code_is_registered_once(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        auth_headers: dict[str, str],
    ) -> None:
        answers = await _at_once(
            real_async_client,
            'POST',
            '/labels/pool/from-codes',
            auth_headers,
            {'codes': [{'short_code': 'SN-1'}]},
        )

        assert _statuses(answers) == [201, 409, 409, 409]
        assert _count(db_session, LabelPool, LabelPool.short_code == 'SN-1') == 1

    async def test_a_shelf_limit_is_set_once(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        test_household: Organization,
        test_user: User,
        auth_headers: dict[str, str],
    ) -> None:
        answers = await _at_once(
            real_async_client,
            'POST',
            '/warehouse/putaway/capacity',
            auth_headers,
            {
                'location_id': str(_shelf(db_session, test_user).id),
                'product_template_id': str(_product(db_session, test_household).id),
                'max_quantity': 5,
            },
        )

        assert _statuses(answers) == [201, 400, 400, 400]
        assert _count(db_session, PutawayCapacity) == 1

    async def test_a_registration_is_requested_once(
        self, real_async_client: AsyncClient, db_session: Session
    ) -> None:
        answers = await _at_once(
            real_async_client,
            'POST',
            '/auth/registration-request',
            {},
            {'email': 'newcomer@example.com'},
        )

        assert _statuses(answers) == [201] * AT_ONCE
        assert _count(db_session, RegistrationRequest) == 1

    async def test_rental_terms_are_saved_by_every_press(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        auth_headers: dict[str, str],
    ) -> None:
        answers = await _at_once(
            real_async_client,
            'PUT',
            '/rentals/terms',
            auth_headers,
            {'body': 'Bring it back clean.'},
        )

        assert _statuses(answers) == [200] * AT_ONCE
        assert _count(db_session, RentalTerms) == 1

    async def test_a_shelf_setting_is_saved_by_every_press(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        test_user: User,
        auth_headers: dict[str, str],
    ) -> None:
        answers = await _at_once(
            real_async_client,
            'PUT',
            f'/warehouse/putaway/capacity-settings/{_shelf(db_session, test_user).id}',
            auth_headers,
            {'single_product': True},
        )

        assert _statuses(answers) == [200] * AT_ONCE
        assert _count(db_session, PutawayLocationSetting) == 1

    async def test_a_home_shelf_question_is_silenced_by_every_press(
        self,
        real_async_client: AsyncClient,
        db_session: Session,
        test_household: Organization,
        auth_headers: dict[str, str],
    ) -> None:
        product = _product(db_session, test_household)

        answers = await _at_once(
            real_async_client,
            'PUT',
            f'/warehouse/putaway/home-shelf/silenced/{product.id}',
            auth_headers,
        )

        assert _statuses(answers) == [204] * AT_ONCE
        assert _count(db_session, PutawayHomeSilenced) == 1
