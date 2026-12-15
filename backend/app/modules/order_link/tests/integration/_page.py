"""The customer's page driven the way the browser drives it."""

from __future__ import annotations

from datetime import date
from typing import Any
from uuid import uuid4

from fastapi.testclient import TestClient
from httpx2 import Response

from app.modules.order_link.tests.conftest import PUBLIC


def bearer(token: str, **extra: str) -> dict[str, str]:
    return {'X-Order-Link': token, **extra}


def read(client: TestClient, token: str) -> dict[str, Any]:
    response = client.get(f'{PUBLIC}/page', headers=bearer(token))
    assert response.status_code == 200, response.text
    return response.json()


def wanted(*lines: tuple[Any, str]) -> list[dict[str, str]]:
    return [
        {'product_id': str(product.id), 'quantity': quantity}
        for product, quantity in lines
    ]


def earliest(client: TestClient, token: str) -> date:
    return date.fromisoformat(read(client, token)['content']['earliest_day'])


def send(
    client: TestClient,
    token: str,
    *lines: tuple[Any, str],
    lang: str = 'en',
    **extra: Any,
) -> Response:
    body = {
        'key': uuid4().hex,
        'lines': wanted(*lines),
        **extra,
    }
    body.setdefault('wanted_date', earliest(client, token).isoformat())
    return client.post(
        f'{PUBLIC}/orders',
        headers=bearer(token, **{'Accept-Language': lang}),
        json=body,
    )


def sent(client: TestClient, token: str, *lines: tuple[Any, str]) -> dict[str, Any]:
    response = send(client, token, *lines)
    assert response.status_code == 201, response.text
    return response.json()


def code_of(response: Response) -> str:
    return response.json()['detail']['code']
