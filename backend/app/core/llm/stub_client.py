"""An in-process stub client for the QA fixture.

A QA pass has no provider key and must not depend on the network; binding a
real provider would make the screen pass fail on credentials rather than on
the screen. A connection whose ``api_base_url`` starts with ``stub://``
resolves here instead of to an HTTP adapter: it answers every request with a
small, schema-valid reading and lists one model. Only the QA fixture writes
such a row; every real provider connection keeps its own adapter.
"""

from __future__ import annotations

import json

from app.core.llm.base import LlmRequest, LlmResponse

#: The scheme that tells the factory this connection is the QA stub.
STUB_URL_PREFIX = 'stub://'

#: What a pasted message or a photographed list reads as: one line to check.
_ANSWER = {
    'customer_name': '',
    'customer_email': '',
    'customer_reference': '',
    'promised_date': '',
    'note': '',
    'lines': [
        {
            'written': '1 x QA Product',
            'product': 'QA Product',
            'quantity': 1,
        }
    ],
}


class StubClient:
    """A client-shaped stub that answers with one fixed order reading."""

    def __init__(self, connection: object) -> None:
        self._conn = connection

    @property
    def connection_name(self) -> str | None:
        name = getattr(self._conn, 'name', None)
        return str(name) if name else None

    @property
    def model_name(self) -> str | None:
        model = getattr(self._conn, 'model_name', None)
        return str(model) if model else 'qa-stub'

    @property
    def connection_provider(self) -> str | None:
        provider = getattr(self._conn, 'provider', None)
        return str(provider) if provider else None

    async def complete(self, request: LlmRequest) -> LlmResponse:
        return LlmResponse(content=json.dumps(_ANSWER), usage={})

    async def list_models(self) -> list[str]:
        return ['qa-stub']
