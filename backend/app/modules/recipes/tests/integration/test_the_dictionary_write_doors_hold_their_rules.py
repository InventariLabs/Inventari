"""What a dictionary's columns and create door refuse is a 422 at every write.

The unit conversions and the nutrition dictionary keep text in columns of a
fixed width, a conversion's metric amount is above zero and a nutrition value
is never negative. A write that breaks one of these is refused by the request's
validation, with the field named, and stores nothing.
"""

from __future__ import annotations

from typing import Any

import pytest
from starlette.testclient import TestClient

DEFAULTS_URL = '/api/v1/recipes/ingredient-defaults'
CONVERSIONS_URL = '/api/v1/recipes/unit-conversions'

#: The width of each text column of ``unit_conversions`` a request writes.
_WIDTHS = {
    'ingredient_key': 100,
    'ingredient_name': 200,
    'source_unit': 50,
    'metric_unit': 10,
    'category': 50,
}

_REQUIRED_TEXTS = ['ingredient_key', 'ingredient_name', 'source_unit', 'metric_unit']

_NUTRIENTS = [
    'calories_kcal',
    'protein_g',
    'fat_g',
    'carbs_g',
    'fiber_g',
    'sugar_g',
    'salt_g',
]


def _conversion(**overrides: Any) -> dict[str, Any]:
    base = {
        'ingredient_key': 'flour',
        'ingredient_name': 'Flour',
        'source_unit': 'cup',
        'metric_quantity': '120',
        'metric_unit': 'g',
    }
    return base | overrides


def _assert_refused(response: Any, kind: str, field: str) -> None:
    assert response.status_code == 422, response.text
    (error,) = response.json()['detail']
    assert error['type'] == kind
    assert error['loc'][-1] == field


def _stored(
    client: TestClient, headers: dict[str, str], conversion_id: str
) -> dict[str, Any]:
    listed = client.get(CONVERSIONS_URL, params={'limit': 200}, headers=headers)
    assert listed.status_code == 200, listed.text
    return next(row for row in listed.json()['items'] if row['id'] == conversion_id)


def _create(client: TestClient, headers: dict[str, str]) -> dict[str, Any]:
    created = client.post(CONVERSIONS_URL, json=_conversion(), headers=headers)
    assert created.status_code == 201, created.text
    row: dict[str, Any] = created.json()
    return row


@pytest.mark.integration
class TestATextWiderThanItsColumn:
    @pytest.mark.parametrize(('field', 'width'), [*_WIDTHS.items(), ('lang', 5)])
    def test_a_new_conversion_is_refused(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        field: str,
        width: int,
    ) -> None:
        response = client.post(
            CONVERSIONS_URL,
            json=_conversion(**{field: 'x' * (width + 1)}),
            headers=auth_headers,
        )

        _assert_refused(response, 'string_too_long', field)

    @pytest.mark.parametrize(('field', 'width'), _WIDTHS.items())
    def test_an_edited_conversion_is_refused(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        field: str,
        width: int,
    ) -> None:
        conversion_id = _create(client, auth_headers)['id']

        response = client.put(
            f'{CONVERSIONS_URL}/{conversion_id}',
            json={field: 'x' * (width + 1)},
            headers=auth_headers,
        )

        _assert_refused(response, 'string_too_long', field)

    def test_texts_as_wide_as_their_columns_are_kept(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        widest = {field: 'x' * width for field, width in _WIDTHS.items()}

        created = client.post(
            CONVERSIONS_URL,
            json=_conversion(**widest, lang='x' * 5),
            headers=auth_headers,
        )
        assert created.status_code == 201, created.text

        edited = client.put(
            f'{CONVERSIONS_URL}/{created.json()["id"]}',
            json=widest,
            headers=auth_headers,
        )
        assert edited.status_code == 200, edited.text

    def test_a_new_nutrition_row_refuses_a_long_language(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        response = client.post(
            DEFAULTS_URL,
            json={'name': 'Flour', 'calories_kcal': '364', 'lang': 'x' * 8},
            headers=auth_headers,
        )

        _assert_refused(response, 'string_too_long', 'lang')


@pytest.mark.integration
class TestABlankConversionText:
    @pytest.mark.parametrize('field', _REQUIRED_TEXTS)
    @pytest.mark.parametrize('value', ['', '   '])
    def test_a_new_conversion_is_refused(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        field: str,
        value: str,
    ) -> None:
        response = client.post(
            CONVERSIONS_URL,
            json=_conversion(**{field: value}),
            headers=auth_headers,
        )

        _assert_refused(response, 'string_too_short', field)

    @pytest.mark.parametrize('field', _REQUIRED_TEXTS)
    @pytest.mark.parametrize('value', ['', '   '])
    def test_an_edited_conversion_is_refused(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        field: str,
        value: str,
    ) -> None:
        created = _create(client, auth_headers)

        response = client.put(
            f'{CONVERSIONS_URL}/{created["id"]}',
            json={field: value},
            headers=auth_headers,
        )

        _assert_refused(response, 'string_too_short', field)
        assert _stored(client, auth_headers, created['id'])[field] == created[field]


@pytest.mark.integration
class TestAnAmountThatIsNotAboveZero:
    @pytest.mark.parametrize('value', ['0', '-5'])
    def test_an_edited_conversion_is_refused(
        self, client: TestClient, auth_headers: dict[str, str], value: str
    ) -> None:
        created = _create(client, auth_headers)

        response = client.put(
            f'{CONVERSIONS_URL}/{created["id"]}',
            json={'metric_quantity': value},
            headers=auth_headers,
        )

        _assert_refused(response, 'greater_than', 'metric_quantity')
        stored = _stored(client, auth_headers, created['id'])
        assert stored['metric_quantity'] == created['metric_quantity']


@pytest.mark.integration
class TestANegativeNutritionValue:
    @pytest.mark.parametrize('field', _NUTRIENTS)
    def test_the_form_is_refused(
        self, client: TestClient, auth_headers: dict[str, str], field: str
    ) -> None:
        response = client.post(
            DEFAULTS_URL,
            json={'name': 'Flour', 'calories_kcal': '364'} | {field: '-0.01'},
            headers=auth_headers,
        )

        _assert_refused(response, 'greater_than_equal', field)

    def test_zero_is_kept(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        response = client.post(
            DEFAULTS_URL,
            json={'name': 'Water'} | dict.fromkeys(_NUTRIENTS, '0'),
            headers=auth_headers,
        )

        assert response.status_code == 201, response.text

    def test_an_imported_row_is_counted_as_an_error(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        sheet = b'name,calories_kcal\nFlour of the mill,364\nAntiflour,-50\n'

        response = client.post(
            f'{DEFAULTS_URL}/import',
            files={'file': ('sheet.csv', sheet, 'text/csv')},
            headers=auth_headers,
        )

        assert response.status_code == 200, response.text
        assert response.json()['created'] == 1
        assert response.json()['errors'] == 1
