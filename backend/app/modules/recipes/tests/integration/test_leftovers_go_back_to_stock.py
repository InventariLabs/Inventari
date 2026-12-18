"""What nobody ate goes back into stock as portions of the dish.

A finished cook can put leftovers away: so many portions of the ones cooked,
at any location, as a record of the dish's product. The recipe remembers that
product, the record is dated by its shelf life — the frozen one in a freezer —
or by a typed date, and it costs its share of what the ingredients cost.
None of it needs the maker module.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_move import StockMove
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.user import User
from tests.integration._shelf import post_on_shelf

from .test_a_partial_take_shows_what_is_left import _flour, _start
from .test_picking_unit_mismatch import RECIPE_URL, _recipe_in_grams, _uom_id

pytestmark = pytest.mark.integration


def _place(db: Session, user: User, name: str, behavior_mode: str) -> StorageLocation:
    storage_type = StorageType(
        organization_id=user.organization_id,
        name=name,
        type_code=f'{name.lower()}-{uuid.uuid4().hex[:6]}',
        behavior_mode=behavior_mode,
    )
    db.add(storage_type)
    db.flush()
    location = StorageLocation(
        organization_id=user.organization_id,
        created_by=user.id,
        storage_type_id=storage_type.id,
        name=name,
    )
    db.add(location)
    db.commit()
    return location


def _product(
    db: Session, user: User, name: str, unit: str = 'pcs', **fields: Any
) -> ProductTemplate:
    template = ProductTemplate(
        id=uuid.uuid4(),
        organization_id=user.organization_id,
        name=name,
        uom_id=_uom_id(db, unit),
        **fields,
    )
    db.add(template)
    db.commit()
    return template


def _cooked(
    client: TestClient,
    headers: dict[str, str],
    db: Session,
    user: User,
    shelf: StorageLocation,
    *,
    servings: int = 4,
) -> tuple[str, str]:
    """A finished cook of *servings*, 200 g of flour at 0.004 a gram each."""
    flour = _flour(db, user)
    record = post_on_shelf(
        client, headers, flour, shelf.id, '5000', purchase_price='0.004'
    )
    recipe_id = _recipe_in_grams(client, headers, db, flour, grams='200')
    started = client.post(
        f'{RECIPE_URL}/{recipe_id}/picking/start',
        json={'servings': servings},
        headers=headers,
    )
    assert started.status_code == 201, started.text
    session_id = started.json()['picking_session_id']
    picked = client.post(
        f'{RECIPE_URL}/{recipe_id}/picking/{session_id}/scan',
        json={'item_id': record['id']},
        headers=headers,
    )
    assert picked.json()['status'] == 'picked', picked.text
    done = client.post(
        f'{RECIPE_URL}/{recipe_id}/picking/{session_id}/complete', headers=headers
    )
    assert done.status_code == 200, done.text
    return recipe_id, session_id


def _put_away(
    client: TestClient,
    headers: dict[str, str],
    recipe_id: str,
    session_id: str,
    **body: Any,
) -> Any:
    return client.post(
        f'{RECIPE_URL}/{recipe_id}/picking/{session_id}/leftovers',
        json=body,
        headers=headers,
    )


def _record(db: Session, item_id: str) -> Item:
    db.expire_all()
    item = db.get(Item, uuid.UUID(item_id))
    assert item is not None
    return item


class TestLeftovers:
    def test_they_become_a_record_of_a_new_product_at_their_share_of_the_cost(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
    ) -> None:
        """800 g of flour cost 3.20; one portion of four is worth 0.80."""
        freezer = _place(db_session, test_user, 'Chest', 'FREEZING')
        recipe_id, session_id = _cooked(
            client, auth_headers, db_session, test_user, test_storage_location
        )

        response = _put_away(
            client,
            auth_headers,
            recipe_id,
            session_id,
            portions='1',
            location_id=str(freezer.id),
            new_product_name='Bread, cooked',
        )

        assert response.status_code == 201, response.text
        body = response.json()
        assert body['product_name'] == 'Bread, cooked'
        assert Decimal(body['quantity']) == Decimal('1')
        assert Decimal(body['unit_cost']) == Decimal('0.8')
        assert Decimal(body['portions_left']) == Decimal('3')
        record = _record(db_session, body['item_id'])
        assert record.storage_location_id == freezer.id
        assert record.quantity == Decimal('1')
        assert record.purchase_price == Decimal('0.8')
        assert str(record.template_id) == body['product_template_id']
        moved = db_session.scalars(
            select(StockMove).where(StockMove.product_template_id == record.template_id)
        ).all()
        assert [(m.to_location_id, m.quantity) for m in moved] == [
            (freezer.id, Decimal('1'))
        ]

    def test_the_recipe_remembers_the_product(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
    ) -> None:
        dish = _product(db_session, test_user, 'Stew portions')
        recipe_id, session_id = _cooked(
            client, auth_headers, db_session, test_user, test_storage_location
        )
        place = str(test_storage_location.id)
        first = _put_away(
            client,
            auth_headers,
            recipe_id,
            session_id,
            portions='1',
            location_id=place,
            product_template_id=str(dish.id),
        )
        assert first.status_code == 201, first.text

        recipe = client.get(f'{RECIPE_URL}/{recipe_id}', headers=auth_headers)
        second = _put_away(
            client,
            auth_headers,
            recipe_id,
            session_id,
            portions='2',
            location_id=place,
        )

        assert recipe.json()['dish_template_id'] == str(dish.id)
        assert second.status_code == 201, second.text
        assert second.json()['product_template_id'] == str(dish.id)
        assert Decimal(second.json()['portions_left']) == Decimal('1')

    @pytest.mark.usefixtures('frozen_clock')
    @pytest.mark.parametrize(
        ('behavior_mode', 'typed', 'days'),
        [('EXPIRY', None, 3), ('FREEZING', None, 90), ('FREEZING', 12, 12)],
    )
    def test_the_record_is_dated_by_the_shelf_life_or_the_typed_date(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
        behavior_mode: str,
        typed: int | None,
        days: int,
    ) -> None:
        dish = _product(
            db_session,
            test_user,
            'Soup portions',
            shelf_life_days=3,
            frozen_shelf_life_days=90,
        )
        place = _place(db_session, test_user, 'Place', behavior_mode)
        recipe_id, session_id = _cooked(
            client, auth_headers, db_session, test_user, test_storage_location
        )
        body: dict[str, Any] = {
            'portions': '1',
            'location_id': str(place.id),
            'product_template_id': str(dish.id),
        }
        if typed is not None:
            body['expiry_date'] = (date.today() + timedelta(days=typed)).isoformat()

        response = _put_away(client, auth_headers, recipe_id, session_id, **body)

        assert response.status_code == 201, response.text
        expected = date.today() + timedelta(days=days)
        assert response.json()['expiry_date'] == expected.isoformat()
        assert _record(db_session, response.json()['item_id']).expiry_date == expected

    def test_a_product_kept_by_weight_takes_how_much_it_is(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
    ) -> None:
        """Two portions of four, 600 g in the box: 1.60 spread over 600 g."""
        dish = _product(db_session, test_user, 'Sauce by weight', unit='g')
        recipe_id, session_id = _cooked(
            client, auth_headers, db_session, test_user, test_storage_location
        )
        body = {
            'portions': '2',
            'location_id': str(test_storage_location.id),
            'product_template_id': str(dish.id),
        }

        unsaid = _put_away(client, auth_headers, recipe_id, session_id, **body)
        said = _put_away(
            client, auth_headers, recipe_id, session_id, quantity='600', **body
        )

        assert unsaid.status_code == 400, unsaid.text
        assert said.status_code == 201, said.text
        assert Decimal(said.json()['quantity']) == Decimal('600')
        assert Decimal(said.json()['unit_cost']) == Decimal('0.002667')

    def test_no_more_portions_than_were_cooked(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
    ) -> None:
        recipe_id, session_id = _cooked(
            client, auth_headers, db_session, test_user, test_storage_location
        )
        body = {
            'location_id': str(test_storage_location.id),
            'new_product_name': 'Bread, cooked',
        }
        first = _put_away(
            client, auth_headers, recipe_id, session_id, portions='3', **body
        )
        assert first.status_code == 201, first.text

        second = _put_away(
            client, auth_headers, recipe_id, session_id, portions='2', **body
        )

        assert second.status_code == 400, second.text
        history = client.get(f'{RECIPE_URL}/{recipe_id}/history', headers=auth_headers)
        assert Decimal(history.json()['items'][0]['leftover_portions']) == Decimal('3')

    def test_a_cook_with_leftovers_away_cannot_be_called_off(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
    ) -> None:
        """Calling it off would put the ingredients back beside the dish."""
        recipe_id, session_id = _cooked(
            client, auth_headers, db_session, test_user, test_storage_location
        )
        away = _put_away(
            client,
            auth_headers,
            recipe_id,
            session_id,
            portions='1',
            location_id=str(test_storage_location.id),
            new_product_name='Bread, cooked',
        )
        assert away.status_code == 201, away.text

        cancelled = client.delete(
            f'{RECIPE_URL}/{recipe_id}/picking/{session_id}', headers=auth_headers
        )

        assert cancelled.status_code == 400, cancelled.text

    def test_an_unfinished_cook_has_nothing_left_over_yet(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
    ) -> None:
        flour = _flour(db_session, test_user)
        recipe_id = _recipe_in_grams(client, auth_headers, db_session, flour)
        session_id = _start(client, auth_headers, recipe_id)['picking_session_id']

        response = _put_away(
            client,
            auth_headers,
            recipe_id,
            session_id,
            portions='1',
            location_id=str(test_storage_location.id),
            new_product_name='Bread, cooked',
        )

        assert response.status_code == 404, response.text

    def test_a_strangers_product_is_not_found(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
    ) -> None:
        stranger = Organization(name='Stranger', enabled_modules=['recipes'])
        db_session.add(stranger)
        db_session.flush()
        theirs = ProductTemplate(organization_id=stranger.id, name='Theirs')
        db_session.add(theirs)
        db_session.commit()
        recipe_id, session_id = _cooked(
            client, auth_headers, db_session, test_user, test_storage_location
        )

        response = _put_away(
            client,
            auth_headers,
            recipe_id,
            session_id,
            portions='1',
            location_id=str(test_storage_location.id),
            product_template_id=str(theirs.id),
        )

        assert response.status_code == 404, response.text

    def test_neither_the_amount_nor_the_leftovers_need_the_maker_module(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
    ) -> None:
        organization = db_session.get(Organization, test_user.organization_id)
        assert organization is not None
        organization.enabled_modules = ['core', 'items', 'locations', 'recipes']
        db_session.commit()
        flour = _flour(db_session, test_user)
        record = post_on_shelf(
            client, auth_headers, flour, test_storage_location.id, '1000'
        )
        recipe_id = _recipe_in_grams(
            client, auth_headers, db_session, flour, grams='200'
        )
        session_id = _start(client, auth_headers, recipe_id)['picking_session_id']

        picked = client.post(
            f'{RECIPE_URL}/{recipe_id}/picking/{session_id}/scan',
            json={'item_id': record['id'], 'quantity': '120'},
            headers=auth_headers,
        )
        client.post(
            f'{RECIPE_URL}/{recipe_id}/picking/{session_id}/complete',
            headers=auth_headers,
        )
        away = _put_away(
            client,
            auth_headers,
            recipe_id,
            session_id,
            portions='1',
            location_id=str(test_storage_location.id),
            new_product_name='Bread, cooked',
        )

        assert Decimal(picked.json()['quantity_consumed']) == Decimal('120')
        assert away.status_code == 201, away.text
        # Nothing the dish was made of carried a price, so none is claimed.
        assert away.json()['unit_cost'] is None
