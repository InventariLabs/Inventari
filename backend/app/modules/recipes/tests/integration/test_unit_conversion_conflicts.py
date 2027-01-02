"""A duplicate unit conversion is refused, not a raw 500.

The unique index holds one row per (organization, ingredient, unit, language).
A second write for the same key is refused, never reaching the client as
``Internal Server Error``; the refusals here name the rule, so the
person at the screen knows to edit the existing conversion.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.modules.recipes.models import UnitConversion

RECIPE_URL = '/api/v1/recipes'
CONVERSIONS_URL = f'{RECIPE_URL}/unit-conversions'


def _payload(**overrides: Any) -> dict[str, Any]:
    base = {
        'ingredient_key': 'flour',
        'ingredient_name': 'Flour',
        'source_unit': 'cup',
        'metric_quantity': '120',
        'metric_unit': 'g',
    }
    base.update(overrides)
    return base


@pytest.mark.integration
class TestAConversionIsKept:
    def test_a_created_conversion_is_listed_by_its_id(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        created = client.post(
            CONVERSIONS_URL, json=_payload(source_unit='tbsp'), headers=auth_headers
        )
        assert created.status_code == 201, created.text
        conversion_id = created.json()['id']

        listed = client.get(CONVERSIONS_URL, headers=auth_headers)

        assert listed.status_code == 200, listed.text
        rows = {row['id']: row for row in listed.json()['items']}
        assert rows[conversion_id]['source_unit'] == 'tbsp'
        assert rows[conversion_id]['ingredient_key'] == 'flour'


@pytest.mark.integration
class TestUnitConversionConflicts:
    def test_create_duplicate_returns_409(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """The organization already holds this ingredient/unit conversion."""
        first = client.post(CONVERSIONS_URL, json=_payload(), headers=auth_headers)
        assert first.status_code == 201

        r = client.post(CONVERSIONS_URL, json=_payload(), headers=auth_headers)
        assert r.status_code == 409
        detail = r.json()['detail']
        assert detail['code'] == 'UNIT_CONVERSION_ALREADY_EXISTS'
        assert 'cup' in detail['message']

    def test_create_duplicate_is_normalised_before_the_check(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """Key and unit are lower-cased and stripped, so case cannot dodge it."""
        client.post(
            CONVERSIONS_URL,
            json=_payload(ingredient_key='Flour', source_unit='Cup'),
            headers=auth_headers,
        )
        r = client.post(
            CONVERSIONS_URL,
            json=_payload(ingredient_key='  flour ', source_unit='cup'),
            headers=auth_headers,
        )
        assert r.status_code == 409

    def test_update_onto_another_conversion_returns_409(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """Editing a conversion onto a taken (ingredient, unit) is refused."""
        client.post(CONVERSIONS_URL, json=_payload(), headers=auth_headers)
        second_id = client.post(
            CONVERSIONS_URL,
            json=_payload(ingredient_key='sugar', ingredient_name='Sugar'),
            headers=auth_headers,
        ).json()['id']

        r = client.put(
            f'{CONVERSIONS_URL}/{second_id}',
            json={'ingredient_key': 'flour'},
            headers=auth_headers,
        )
        assert r.status_code == 409
        assert r.json()['detail']['code'] == 'UNIT_CONVERSION_ALREADY_EXISTS'

    def test_update_refusal_names_the_conversion_that_holds_the_pair(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """The reader is told which conversion to edit, not the one in hand."""
        client.post(CONVERSIONS_URL, json=_payload(), headers=auth_headers)
        second_id = client.post(
            CONVERSIONS_URL,
            json=_payload(ingredient_key='sugar', ingredient_name='Sugar'),
            headers=auth_headers,
        ).json()['id']

        r = client.put(
            f'{CONVERSIONS_URL}/{second_id}',
            json={'ingredient_key': 'flour'},
            headers=auth_headers,
        )

        assert r.status_code == 409, r.text
        message = r.json()['detail']['message']
        assert '"Flour"' in message
        assert 'Sugar' not in message

    def test_a_refused_update_leaves_the_edited_conversion_as_it_was(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        client.post(CONVERSIONS_URL, json=_payload(), headers=auth_headers)
        second_id = client.post(
            CONVERSIONS_URL,
            json=_payload(ingredient_key='sugar', ingredient_name='Sugar'),
            headers=auth_headers,
        ).json()['id']

        client.put(
            f'{CONVERSIONS_URL}/{second_id}',
            json={'ingredient_key': 'flour', 'ingredient_name': 'Renamed'},
            headers=auth_headers,
        )

        listed = client.get(CONVERSIONS_URL, headers=auth_headers).json()['items']
        row = next(r for r in listed if r['id'] == second_id)
        assert (row['ingredient_key'], row['ingredient_name']) == ('sugar', 'Sugar')

    def test_overriding_a_default_twice_names_the_override_that_holds_it(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
    ) -> None:
        """An edit of a system default is refused by naming the organization's own row."""
        default = UnitConversion(
            organization_id=None,
            ingredient_key='flour',
            ingredient_name='Flour (wheat)',
            source_unit='cup',
            metric_quantity=Decimal('125'),
            metric_unit='g',
            is_system=True,
        )
        db_session.add(default)
        db_session.commit()
        client.post(
            CONVERSIONS_URL,
            json=_payload(ingredient_name='My flour'),
            headers=auth_headers,
        )

        r = client.put(
            f'{CONVERSIONS_URL}/{default.id}',
            json={'metric_quantity': '130'},
            headers=auth_headers,
        )

        assert r.status_code == 409, r.text
        assert '"My flour"' in r.json()['detail']['message']

    def test_an_update_stores_key_and_units_as_a_create_does(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        own_id = client.post(
            CONVERSIONS_URL, json=_payload(), headers=auth_headers
        ).json()['id']

        r = client.put(
            f'{CONVERSIONS_URL}/{own_id}',
            json={
                'ingredient_key': '  Rye ',
                'ingredient_name': ' Rye flour ',
                'source_unit': ' CUP ',
                'metric_unit': ' ML ',
                'category': ' Liquid ',
            },
            headers=auth_headers,
        )

        assert r.status_code == 200, r.text
        stored = r.json()
        assert stored['ingredient_key'] == 'rye'
        assert stored['ingredient_name'] == 'Rye flour'
        assert stored['source_unit'] == 'cup'
        assert stored['metric_unit'] == 'ml'
        assert stored['category'] == 'liquid'

    @pytest.mark.parametrize(
        ('second', 'change'),
        [
            (
                {'ingredient_key': 'sugar', 'ingredient_name': 'Sugar'},
                {'ingredient_key': ' Flour '},
            ),
            ({'source_unit': 'tbsp'}, {'source_unit': ' CUP '}),
        ],
        ids=['ingredient_key', 'source_unit'],
    )
    def test_update_onto_a_case_variant_of_a_taken_pair_returns_409(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        second: dict[str, str],
        change: dict[str, str],
    ) -> None:
        """Case cannot dodge the unique key on an edit either."""
        client.post(CONVERSIONS_URL, json=_payload(), headers=auth_headers)
        second_id = client.post(
            CONVERSIONS_URL, json=_payload(**second), headers=auth_headers
        ).json()['id']

        r = client.put(
            f'{CONVERSIONS_URL}/{second_id}', json=change, headers=auth_headers
        )

        assert r.status_code == 409, r.text
        assert r.json()['detail']['code'] == 'UNIT_CONVERSION_ALREADY_EXISTS'


@pytest.mark.integration
class TestAConversionListedOnceIsHeldOnce:
    """The list shows one row per ingredient and unit whatever language each was
    written in, so a second one in another language would stand in its place.
    """

    @pytest.mark.parametrize(
        'second',
        [
            {},
            {'source_unit': 'szklanka'},
            {'ingredient_key': 'another-key', 'ingredient_name': ' FLOUR '},
        ],
        ids=['same_unit', 'polish_unit_name', 'same_name_other_key'],
    )
    def test_a_create_in_another_language_is_refused(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        second: dict[str, str],
    ) -> None:
        client.post(CONVERSIONS_URL, json=_payload(lang='en'), headers=auth_headers)

        r = client.post(
            CONVERSIONS_URL,
            json=_payload(lang='pl', metric_quantity='1', **second),
            headers=auth_headers,
        )

        assert r.status_code == 409, r.text
        listed = client.get(CONVERSIONS_URL, headers=auth_headers).json()['items']
        assert [Decimal(row['metric_quantity']) for row in listed] == [Decimal('120')]

    def test_an_edit_onto_a_row_of_another_language_is_refused(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        client.post(CONVERSIONS_URL, json=_payload(lang='en'), headers=auth_headers)
        second_id = client.post(
            CONVERSIONS_URL,
            json=_payload(ingredient_key='sugar', ingredient_name='Sugar', lang='pl'),
            headers=auth_headers,
        ).json()['id']

        r = client.put(
            f'{CONVERSIONS_URL}/{second_id}',
            json={'ingredient_name': 'Flour'},
            headers=auth_headers,
        )

        assert r.status_code == 409, r.text

    def test_rows_already_held_twice_can_still_have_their_amount_edited(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
    ) -> None:
        first = client.post(
            CONVERSIONS_URL, json=_payload(lang='en'), headers=auth_headers
        ).json()
        db_session.add(
            UnitConversion(
                organization_id=uuid.UUID(first['organization_id']),
                lang='pl',
                ingredient_key='flour',
                ingredient_name='Flour',
                source_unit='cup',
                metric_quantity=Decimal('130'),
                metric_unit='g',
                is_system=False,
            )
        )
        db_session.commit()

        r = client.put(
            f'{CONVERSIONS_URL}/{first["id"]}',
            json={'ingredient_name': 'Flour', 'metric_quantity': '125'},
            headers=auth_headers,
        )

        assert r.status_code == 200, r.text

    def test_the_refusal_names_the_unit_in_the_readers_language(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        headers = {**auth_headers, 'Accept-Language': 'pl'}
        client.post(CONVERSIONS_URL, json=_payload(lang='pl'), headers=headers)

        r = client.post(CONVERSIONS_URL, json=_payload(lang='pl'), headers=headers)

        assert r.status_code == 409, r.text
        message = r.json()['detail']['message']
        assert 'szklanka' in message
        assert 'cup' not in message
