"""A pasted message or a photographed list is drafted into an order, and saved by nobody but the person."""

from __future__ import annotations

import io
import json
from collections.abc import Iterator
from datetime import date, timedelta
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.core.llm.base import LlmResponse
from app.core.llm.enums import LlmCapability
from app.core.llm.purpose_registry import get_purpose
from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User

from ._scene import API, order_of, stock_line

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _answer(*lines: dict[str, Any], **header: Any) -> str:
    return json.dumps({**header, 'lines': list(lines)})


class _Connection:
    """A bound AI connection that answers what a test tells it to."""

    def __init__(self) -> None:
        self.client = AsyncMock()
        self.client.connection_name = 'Order reader'
        self.client.model_name = 'gpt-4o-mini'
        self.resolve = AsyncMock(return_value=self.client)

    def answers(self, content: str) -> None:
        self.client.complete = AsyncMock(
            return_value=LlmResponse(content=content, usage={})
        )

    @property
    def request(self) -> Any:
        call = self.client.complete.await_args
        assert call is not None
        return call.args[0]

    @property
    def purpose(self) -> str:
        call = self.resolve.await_args
        assert call is not None
        return str(call.args[2])


@pytest.fixture
def ai() -> Iterator[_Connection]:
    connection = _Connection()
    with patch(
        'app.core.public_api.llm.CoreLlmAPI.get_client_for_purpose_async',
        connection.resolve,
    ):
        yield connection


def _paste(client: TestClient, headers: dict[str, str], text: str) -> Any:
    return client.post(f'{API}/orders/draft/text', headers=headers, json={'text': text})


def _orders(client: TestClient, headers: dict[str, str]) -> list[Any]:
    items: list[Any] = client.get(f'{API}/orders', headers=headers).json()['items']
    return items


class TestTheTwoAiPurposes:
    @pytest.mark.parametrize(
        ('key', 'capability'),
        [
            ('sales.order_parse', LlmCapability.TEXT),
            ('sales.order_photo', LlmCapability.VISION),
        ],
    )
    def test_each_kind_of_input_is_a_purpose_with_a_probe(
        self,
        client: TestClient,
        headers: dict[str, str],
        key: str,
        capability: LlmCapability,
    ) -> None:
        listed = client.get('/api/v1/ai-connections/purposes', headers=headers).json()
        assert key in [purpose['key'] for purpose in listed['items']]
        spec = get_purpose(key)
        assert spec is not None
        assert spec.capability == capability
        probe = spec.probe
        assert probe is not None
        assert bool(probe.build_request().images) == (
            capability == LlmCapability.VISION
        )
        probe.validate(_answer({'written': '3 honey', 'product': 'honey'}))
        for useless in ('I cannot read this', _answer()):
            with pytest.raises(ValueError):
                probe.validate(useless)


class TestAPastedMessage:
    def test_it_drafts_the_customer_and_the_lines_and_saves_nothing(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
        ai: _Connection,
    ) -> None:
        h.create_template(sales_org, name='Honey lime')
        h.create_template(sales_org, name='Honey heather')
        promised = (date.today() + timedelta(days=30)).isoformat()
        ai.answers(
            _answer(
                {
                    'written': '12x syrups raspberry pls',
                    'product': 'raspberry syrups',
                    'quantity': 12,
                },
                {'written': '2 honey', 'product': 'honey', 'quantity': '2'},
                {'written': 'and some jam', 'product': 'jam'},
                customer_name='café aroma',
                customer_reference='PO-7',
                promised_date=promised,
                note='Before noon',
            )
        )

        response = _paste(client, headers, 'Hi, 12x syrups raspberry pls...')

        assert response.status_code == 200, response.text
        draft = response.json()
        assert draft['partner_id'] == str(customer.id)
        assert draft['customer_reference'] == 'PO-7'
        assert draft['promised_date'] == promised
        assert draft['note'] == 'Before noon'
        matched, ambiguous, unknown = draft['lines']
        assert matched['product_template_id'] == str(syrup.id)
        assert matched['product_name'] == 'Raspberry syrup'
        assert matched['quantity'] == '12.000'
        assert float(matched['price']) == 11.5
        # Two honeys answer to "honey": the person chooses.
        assert ambiguous['product_template_id'] is None
        assert ambiguous['written'] == '2 honey'
        assert ambiguous['quantity'] == '2.000'
        assert unknown['product_template_id'] is None
        assert unknown['quantity'] is None
        assert ai.purpose == 'sales.order_parse'
        assert 'Hi, 12x syrups raspberry pls...' in ai.request.prompt
        assert _orders(client, headers) == []

    @pytest.mark.parametrize(
        ('said', 'recognised'),
        [
            ({'customer_email': 'CAFE@example.com', 'customer_name': 'Ann'}, True),
            ({'customer_name': 'Aroma'}, True),
            ({'customer_name': 'Somebody else'}, False),
            ({}, False),
        ],
    )
    def test_the_customer_is_named_only_when_one_answers(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        ai: _Connection,
        said: dict[str, str],
        recognised: bool,
    ) -> None:
        ai.answers(_answer({'written': 'jam', 'product': 'jam'}, **said))

        draft = _paste(client, headers, 'jam please').json()

        assert draft['partner_id'] == (str(customer.id) if recognised else None)

    def test_a_name_two_customers_share_is_left_to_the_person(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        ai: _Connection,
    ) -> None:
        h.create_partner(sales_org, sales_user, name='Bar Aroma', type='CUSTOMER')
        ai.answers(_answer({'written': 'jam', 'product': 'jam'}, customer_name='Aroma'))

        assert _paste(client, headers, 'jam').json()['partner_id'] is None

    @pytest.mark.parametrize(
        ('answer', 'code'),
        [
            ('Sorry, I cannot help with that.', 'SALES_MESSAGE_NOT_UNDERSTOOD'),
            (_answer(), 'SALES_MESSAGE_NO_LINES'),
        ],
    )
    def test_an_answer_with_no_order_in_it_is_refused_in_words(
        self,
        client: TestClient,
        headers: dict[str, str],
        ai: _Connection,
        answer: str,
        code: str,
    ) -> None:
        ai.answers(answer)

        response = _paste(client, headers, 'hello')

        assert response.status_code == 400, response.text
        assert response.json()['detail']['code'] == code

    def test_without_a_connection_it_says_to_set_one_up(
        self, client: TestClient, headers: dict[str, str], ai: _Connection
    ) -> None:
        ai.resolve.return_value = None

        response = _paste(client, headers, 'jam')

        assert response.status_code == 503, response.text
        assert response.json()['detail']['code'] == 'LLM_PURPOSE_UNBOUND'


class TestAPhotographedList:
    def test_the_photograph_goes_to_the_photo_connection(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        trading: dict[str, Any],
        ai: _Connection,
    ) -> None:
        ai.answers(
            _answer(
                {
                    'written': 'raspberry syrup x3',
                    'product': 'Raspberry syrup',
                    'quantity': 3,
                }
            )
        )
        picture = io.BytesIO()
        Image.new('RGB', (2400, 1800), (255, 255, 255)).save(picture, format='PNG')

        response = client.post(
            f'{API}/orders/draft/photo',
            headers=headers,
            files={'file': ('list.png', picture.getvalue(), 'image/png')},
        )

        assert response.status_code == 200, response.text
        assert response.json()['lines'][0]['product_template_id'] == str(syrup.id)
        assert ai.purpose == 'sales.order_photo'
        sent = Image.open(io.BytesIO(ai.request.images[0]))
        assert sent.size == (1600, 1200)
        assert _orders(client, headers) == []

    def test_a_file_that_is_no_picture_is_refused_before_the_model(
        self, client: TestClient, headers: dict[str, str], ai: _Connection
    ) -> None:
        response = client.post(
            f'{API}/orders/draft/photo',
            headers=headers,
            files={'file': ('list.png', b'not a picture', 'image/png')},
        )

        assert response.status_code == 400, response.text
        assert response.json()['detail']['code'] == 'IMAGE_UNREADABLE'
        ai.client.complete.assert_not_called()


class TestTheConfirmedDraft:
    @pytest.mark.parametrize(
        ('extra', 'origin'), [({'from_message': True}, 'message'), ({}, 'typed')]
    )
    def test_the_order_keeps_where_it_came_from(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
        extra: dict[str, bool],
        origin: str,
    ) -> None:
        order = order_of(
            client, headers, customer, [stock_line(syrup)], as_offer=True, **extra
        )

        assert order['origin'] == origin
