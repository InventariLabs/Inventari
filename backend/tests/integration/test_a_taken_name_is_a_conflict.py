"""A name that is already taken answers 409, whatever kind of record it names.

The status comes from the class the service raises, so a client reads "taken"
the same way from every route, and the ``code`` says which name it was.
"""

import pytest
from fastapi import status

pytestmark = pytest.mark.integration


@pytest.mark.parametrize(
    ('path', 'payload', 'code'),
    [
        (
            '/api/v1/partners',
            {'name': 'Acme', 'type': 'SUPPLIER'},
            'PARTNER_NAME_EXISTS',
        ),
        ('/api/v1/locations/', {'name': 'Receiving'}, 'STORAGE_CONFLICT'),
        ('/api/v1/categories', {'name': 'Fasteners'}, 'CATEGORY_NAME_TAKEN'),
        (
            '/api/v1/location-types',
            {'name': 'Crate', 'type_code': 'CRATE'},
            'STORAGE_TYPE_EXISTS',
        ),
        ('/api/v1/roles', {'name': 'Picker', 'permissions': []}, 'ROLE_NAME_TAKEN'),
    ],
)
def test_the_second_record_of_a_name_is_a_conflict(
    client, auth_headers, path, payload, code
) -> None:
    first = client.post(path, headers=auth_headers, json=payload)
    assert first.status_code == status.HTTP_201_CREATED, first.text

    again = client.post(path, headers=auth_headers, json=payload)

    assert again.status_code == status.HTTP_409_CONFLICT, again.text
    detail = again.json()['detail']
    assert detail['code'] == code
    assert detail['lang'] == 'en'
