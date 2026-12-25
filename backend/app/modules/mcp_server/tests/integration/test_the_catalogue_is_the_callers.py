"""A client is told of what its key may call, in the language it asked for.

An agent plans from the catalogue: a write tool offered to a read-only key is a
plan that ends in a refusal, and a text in another language is one more thing
the agent has to carry over to the person it works for.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.i18n.service import set_current_lang
from app.models.organization import Organization
from app.models.user import User
from app.modules.mcp_server._catalogue import RESOURCE_PERMISSIONS, TOOL_PERMISSIONS
from app.modules.mcp_server._http import build_server
from app.modules.mcp_server.tests.conftest import issue_key

_MODULE = Path(__file__).resolve().parents[2]
_LANGUAGES = ['en', 'pl', 'de', 'fr', 'es', 'pt']
_WRITES = {'create_item', 'correct_stock'}
_RECEIPTS = {'prepare_receipt', 'get_receipt_status'}


def _catalog(language: str) -> dict[str, str]:
    path = _MODULE / 'i18n' / f'{language}.json'
    return json.loads(path.read_text('utf-8'))


def _tools(mcp_call, key: str, language: str = 'en') -> dict[str, dict[str, Any]]:
    answer = mcp_call(key, 'tools/list', language=language).json()
    return {tool['name']: tool for tool in answer['result']['tools']}


@pytest.fixture
def full_key(db_session: Session, mcp_org: Organization, mcp_user: User) -> str:
    return issue_key(
        db_session,
        mcp_org,
        mcp_user,
        permissions=['mcp_server:use', *sorted(set(TOOL_PERMISSIONS.values()))],
    )


@pytest.fixture
def write_only_key(db_session: Session, mcp_org: Organization, mcp_user: User) -> str:
    return issue_key(
        db_session, mcp_org, mcp_user, permissions=['mcp_server:use', 'items:write']
    )


class TestWhatIsOffered:
    def test_a_read_only_key_is_offered_no_write(self, mcp_call, mcp_key: str) -> None:
        offered = set(_tools(mcp_call, mcp_key))

        assert offered == set(TOOL_PERMISSIONS) - _WRITES - _RECEIPTS

    def test_a_key_is_offered_the_tools_of_the_permission_it_holds(
        self, mcp_call, write_only_key: str
    ) -> None:
        assert set(_tools(mcp_call, write_only_key)) == _WRITES

    def test_a_tool_left_out_is_refused_before_its_arguments_are_read(
        self, mcp_tool, mcp_key: str
    ) -> None:
        result = mcp_tool(mcp_key, 'create_item', {'quantity': '4,5'})

        assert result['isError'] is True
        assert result['content'][0]['text'].startswith('PERMISSION_REQUIRED: ')

    def test_resources_follow_the_same_rule(
        self, mcp_call, mcp_key: str, write_only_key: str
    ) -> None:
        def offered(key: str) -> set[str]:
            answer = mcp_call(key, 'resources/list').json()
            return {resource['uri'] for resource in answer['result']['resources']}

        assert offered(mcp_key) == set(RESOURCE_PERMISSIONS)
        assert offered(write_only_key) == set()

    def test_a_resource_left_out_is_refused_by_the_name_the_key_form_uses(
        self, mcp_call, write_only_key: str
    ) -> None:
        uri = 'inventari://org/overview'
        response = mcp_call(
            write_only_key, 'resources/read', params={'uri': uri}, name=uri
        )

        assert 'Read products and stock levels' in response.text
        assert 'items:read' not in response.text


class TestTheLanguage:
    @pytest.mark.parametrize('language', _LANGUAGES)
    def test_every_text_of_the_catalogue_is_the_readers(
        self, mcp_call, full_key: str, language: str
    ) -> None:
        texts = _catalog(language)

        tools = _tools(mcp_call, full_key, language)
        resources = mcp_call(full_key, 'resources/list', language=language)

        assert set(tools) == set(TOOL_PERMISSIONS)
        for name, tool in tools.items():
            assert tool['title'] == texts[f'tool_{name}_title']
            assert tool['description'] == texts[f'tool_{name}_description']
            described = tool['inputSchema']
            for part in (described, *described.get('$defs', {}).values()):
                for argument, schema in part['properties'].items():
                    assert schema['description'] == texts[f'tool_{name}_arg_{argument}']
        for resource in resources.json()['result']['resources']:
            prefix = f'resource_{resource["name"].replace("-", "_")}'
            assert resource['title'] == texts[f'{prefix}_title']
            assert resource['description'] == texts[f'{prefix}_description']

    @pytest.mark.parametrize('language', _LANGUAGES[1:])
    def test_a_language_has_words_of_its_own(self, language: str) -> None:
        english, translated = _catalog('en'), _catalog(language)

        copied = [
            key
            for key, text in english.items()
            if key.startswith(('tool_', 'resource_', 'instructions'))
            and translated.get(key, text) == text
        ]
        assert copied == []

    async def test_one_request_leaves_its_language_to_itself(self) -> None:
        """Two callers at once: the second list is built while the first is held."""

        def described(tools: list[Any]) -> dict[str, str]:
            return {
                tool.name: json.dumps(tool.input_schema, sort_keys=True)
                for tool in tools
            }

        server = build_server()
        try:
            set_current_lang('en')
            english = await server.list_tools()
            before = described(english)
            set_current_lang('pl')
            polish = described(await server.list_tools())
        finally:
            set_current_lang('en')

        assert polish != before
        assert described(english) == before


class TestTheInstructions:
    def _handshake(self, client: TestClient, key: str) -> str:
        response = client.post(
            '/api/v1/mcp-server/mcp',
            json={
                'jsonrpc': '2.0',
                'id': 1,
                'method': 'initialize',
                'params': {
                    'protocolVersion': '2025-11-25',
                    'capabilities': {},
                    'clientInfo': {'name': 'test', 'version': '1'},
                },
            },
            headers={
                'X-API-Key': key,
                'Accept': 'application/json, text/event-stream',
                'Accept-Language': 'pl',
            },
        )
        assert response.status_code == 200, response.text
        return response.json()['result']['instructions']

    def test_both_revisions_answer_them_in_the_readers_language(
        self, client: TestClient, mcp_call, mcp_write_key: str
    ) -> None:
        texts = _catalog('pl')

        discovered = mcp_call(mcp_write_key, 'server/discover', language='pl').json()
        instructions = discovered['result']['instructions']

        assert instructions.startswith(texts['instructions'])
        assert texts['instructions_items_write'] in instructions
        assert self._handshake(client, mcp_write_key) == instructions

    def test_they_name_no_tool_the_key_cannot_call(
        self, client: TestClient, mcp_key: str, write_only_key: str
    ) -> None:
        read_only = self._handshake(client, mcp_key)
        write_only = self._handshake(client, write_only_key)

        assert 'search_items' in read_only
        assert not any(name in read_only for name in _WRITES)
        assert all(name in write_only for name in _WRITES)
        assert 'search_items' not in write_only
