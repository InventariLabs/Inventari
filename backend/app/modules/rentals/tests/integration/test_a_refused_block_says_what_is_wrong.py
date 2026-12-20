"""A block whose times are the wrong way round is told what is wrong with them."""

from __future__ import annotations

import pytest
from fastapi import status
from fastapi.testclient import TestClient

pytestmark = pytest.mark.integration


@pytest.mark.parametrize(
    ('lang', 'sentence'),
    [
        ('en', 'The block ends before it starts'),
        ('pl', 'Blokada kończy się przed rozpoczęciem'),
        ('de', 'Die Sperre endet vor ihrem Beginn'),
        ('fr', 'Le blocage se termine avant de commencer'),
        ('es', 'El bloqueo termina antes de empezar'),
        ('pt', 'O bloqueio termina antes de começar'),
    ],
)
def test_a_block_ending_before_it_starts_says_so(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors: list,
    lang: str,
    sentence: str,
) -> None:
    response = client.post(
        '/api/v1/rentals/blocks',
        headers={**rental_auth, 'Accept-Language': lang},
        json={
            'item_id': str(projectors[0].id),
            'reason': 'Lamp',
            'starts_at': '2030-05-02T10:00:00Z',
            'ends_at': '2030-05-01T10:00:00Z',
        },
    )

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()['detail'][0]['msg'] == sentence
