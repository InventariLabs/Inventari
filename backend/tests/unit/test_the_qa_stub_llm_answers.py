"""The QA fixture's AI connection is a stub, not a real provider.

A screen pass has no provider key and must not spend money or need the
network; the ``stub://`` connection answers the sales order-reading shape
itself, and every real provider keeps its own HTTP adapter.
"""

from __future__ import annotations

from types import SimpleNamespace

from app.core.llm.base import LlmRequest
from app.core.llm.factory import get_client
from app.core.llm.openai_client import OpenAiCompatibleClient
from app.core.llm.stub_client import STUB_URL_PREFIX, StubClient
from app.modules.sales._reading import parse_reading


def _connection(base_url: str) -> SimpleNamespace:
    return SimpleNamespace(
        provider='custom',
        api_key_enc='',
        api_base_url=base_url,
        model_name='qa-stub',
        name='QA order reader',
        temperature=None,
        max_tokens=None,
        top_p=None,
        capabilities=['text', 'vision'],
    )


class TestTheQaStub:
    async def test_a_stub_url_gets_the_answering_stub_not_an_http_client(self):
        client = get_client(_connection(f'{STUB_URL_PREFIX}qa-order-reader'))

        assert isinstance(client, StubClient)
        assert client.connection_name == 'QA order reader'
        assert client.connection_provider == 'custom'

    async def test_its_answer_parses_as_an_order_reading(self):
        client = get_client(_connection(f'{STUB_URL_PREFIX}qa-order-reader'))

        response = await client.complete(LlmRequest(prompt='12 x honey'))
        reading = parse_reading(response.content)

        assert len(reading.lines) == 1
        assert reading.lines[0].product == 'QA Product'

    async def test_a_real_custom_url_keeps_the_http_client(self):
        client = get_client(_connection('https://example.com/v1'))

        assert isinstance(client, OpenAiCompatibleClient)
