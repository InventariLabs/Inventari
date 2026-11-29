"""A number wider than its column is a refusal that names the bound.

The nutrition dictionary keeps ``numeric(8, 2)`` and a unit conversion's metric
amount ``numeric(10, 3)``; a larger number, of either sign, is a keyed 422.
"""

from __future__ import annotations

from typing import Any

import pytest
from starlette.testclient import TestClient

DEFAULTS_URL = '/api/v1/recipes/ingredient-defaults'
CONVERSIONS_URL = '/api/v1/recipes/unit-conversions'

_NUTRIENTS = [
    'calories_kcal',
    'protein_g',
    'fat_g',
    'carbs_g',
    'fiber_g',
    'sugar_g',
    'salt_g',
]


def _default(**overrides: Any) -> dict[str, Any]:
    return {'name': 'Flour', 'calories_kcal': '364'} | overrides


def _conversion(**overrides: Any) -> dict[str, Any]:
    base = {
        'ingredient_key': 'flour',
        'ingredient_name': 'Flour',
        'source_unit': 'cup',
        'metric_quantity': '120',
        'metric_unit': 'g',
    }
    return base | overrides


def _assert_refused(response: Any, code: str, field: str, ceiling: str) -> None:
    assert response.status_code == 422, response.text
    (error,) = response.json()['detail']
    assert error['code'] == code
    assert error['loc'][-1] == field
    assert ceiling in error['msg']


@pytest.mark.integration
class TestADictionaryNumberPastItsColumn:
    @pytest.mark.parametrize('field', _NUTRIENTS)
    @pytest.mark.parametrize('value', ['10000000', '999999.995', '-10000000'])
    def test_a_nutrient_is_refused(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        field: str,
        value: str,
    ) -> None:
        response = client.post(
            DEFAULTS_URL, json=_default(**{field: value}), headers=auth_headers
        )

        _assert_refused(
            response, 'INGREDIENT_DEFAULT_VALUE_ABOVE_CEILING', field, '999999.99'
        )
        assert 'Flour' in response.json()['detail'][0]['msg']

    def test_the_largest_nutrient_is_kept(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        response = client.post(
            DEFAULTS_URL,
            json=_default(**dict.fromkeys(_NUTRIENTS, '999999.99')),
            headers=auth_headers,
        )

        assert response.status_code == 201, response.text

    @pytest.mark.parametrize('value', ['100000000', '9999999.9995'])
    def test_a_new_conversion_is_refused(
        self, client: TestClient, auth_headers: dict[str, str], value: str
    ) -> None:
        response = client.post(
            CONVERSIONS_URL,
            json=_conversion(metric_quantity=value),
            headers=auth_headers,
        )

        _assert_refused(
            response,
            'UNIT_CONVERSION_QUANTITY_ABOVE_CEILING',
            'metric_quantity',
            '9999999.999',
        )

    @pytest.mark.parametrize('value', ['100000000', '-100000000'])
    def test_an_edited_conversion_is_refused(
        self, client: TestClient, auth_headers: dict[str, str], value: str
    ) -> None:
        created = client.post(CONVERSIONS_URL, json=_conversion(), headers=auth_headers)
        assert created.status_code == 201, created.text

        response = client.put(
            f'{CONVERSIONS_URL}/{created.json()["id"]}',
            json={'metric_quantity': value},
            headers=auth_headers,
        )

        _assert_refused(
            response,
            'UNIT_CONVERSION_QUANTITY_ABOVE_CEILING',
            'metric_quantity',
            '9999999.999',
        )

    def test_the_largest_conversion_is_kept_on_create_and_edit(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        created = client.post(
            CONVERSIONS_URL,
            json=_conversion(metric_quantity='9999999.999'),
            headers=auth_headers,
        )
        assert created.status_code == 201, created.text

        edited = client.put(
            f'{CONVERSIONS_URL}/{created.json()["id"]}',
            json={'metric_quantity': '9999999.999'},
            headers=auth_headers,
        )

        assert edited.status_code == 200, edited.text
