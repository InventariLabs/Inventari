"""The helper-copy gate finds a copied test helper, and only a copy."""

from __future__ import annotations

import ast
import importlib.util
import os
import re
from pathlib import Path
from types import ModuleType

import pytest

_SCRIPT = (
    Path(__file__).resolve().parents[2] / 'scripts' / 'check_test_helper_copies.py'
)
_WAREHOUSE = 'backend/app/modules/warehouse/tests/integration/test_t.py'
_MODULE_CONFTEST = 'backend/app/modules/my_module/tests/integration/conftest.py'
_ELSEWHERE = 'backend/tests/integration/test_t.py'


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location('check_test_helper_copies', _SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope='module')
def gate() -> ModuleType:
    return _load()


def _rules(gate: ModuleType, text: str, path: str = _ELSEWHERE) -> list[str]:
    return [copy.rule for copy in gate.scan(path, text)]


@pytest.mark.parametrize(
    'source',
    [
        # the helper by its usual name, whatever its body
        'def _auth(user):\n    return auth_headers_for(user)\n',
        'def _headers(h, user):\n    return h.get_auth_headers(user)\n',
        # a fixture under another name that builds the header itself
        (
            '@pytest.fixture\n'
            'def admin_headers(admin):\n'
            "    token = create_access_token(data={'sub': str(admin.id)})\n"
            "    return {'Authorization': f'Bearer {token}'}\n"
        ),
        # a helper nested in a test is a helper
        (
            'def test_x():\n'
            '    def me(token):\n'
            "        return {'Authorization': f'Bearer {token}'}\n"
        ),
        # the header spelled without an f-string
        "def me(token):\n    return {'Authorization': 'Bearer ' + token}\n",
        "def me(token):\n    return {'Authorization': 'Bearer {}'.format(token)}\n",
        "def me(token):\n    return {'Authorization': 'Bearer %s' % token}\n",
    ],
)
def test_a_header_built_by_a_helper_is_a_copy(gate: ModuleType, source: str) -> None:
    assert _rules(gate, source) == ['auth-header']


def test_a_test_may_spell_out_the_header_it_is_about(gate: ModuleType) -> None:
    source = (
        'def test_a_garbage_token_is_refused(client):\n'
        "    client.get('/me', headers={'Authorization': f'Bearer {garbage}'})\n"
    )

    assert _rules(gate, source) == []


def test_a_helper_that_uses_the_shared_one_is_not_a_copy(gate: ModuleType) -> None:
    source = (
        '@pytest.fixture\n'
        'def admin_headers(admin):\n'
        '    return auth_headers_for(admin)\n'
    )

    assert _rules(gate, source) == []


@pytest.mark.parametrize(
    'source',
    [
        '@pytest.fixture\ndef h(db_session):\n    return ModuleTestHelper(db_session)\n',
        (
            'class TestX:\n'
            '    @pytest.fixture\n'
            '    def h(self, db_session):\n'
            '        return ModuleTestHelper(db_session)\n'
        ),
    ],
)
def test_an_h_fixture_outside_the_root_conftest_is_a_copy(
    gate: ModuleType, source: str
) -> None:
    assert _rules(gate, source) == ['h-fixture']
    assert _rules(gate, source, 'backend/conftest.py') == []


@pytest.mark.parametrize(
    'call',
    [
        "client.post('/api/v1/warehouse/documents', headers=h, json=body)",
        'client.post(DOCS, headers=h, json=body)',
        "client.post(f'{API}/documents', headers=h, json=body)",
        "client.patch(f'/api/v1/warehouse/documents/{doc_id}/confirm', headers=h)",
        'client.patch(f\'{DOCS}/{doc["id"]}/complete\', headers=h, json={})',
        # the URL spelled by concatenation
        "client.patch(DOCS + f'/{doc_id}/confirm', headers=h)",
        "client.post(API + '/documents', headers=h, json=body)",
        # the URL kept in a local variable first
        (
            "path = f'/api/v1/warehouse/documents/{doc_id}'\n"
            "    client.patch(f'{path}/confirm', headers=h)"
        ),
        "doc_url = f'{DOCS}/{doc_id}'\n    client.patch(doc_url + '/complete', headers=h)",
        # the step taken from a loop over the transitions
        (
            "for step in ('confirm', 'complete'):\n"
            "        client.patch(f'{DOCS}/{doc_id}/{step}', headers=h)"
        ),
        (
            "for step, sent in (('confirm', None), ('complete', body)):\n"
            "        client.patch(f'{DOCS}/{doc_id}/{step}', headers=h, json=sent)"
        ),
        # one of the URLs a condition picks
        "client.post(DOCS + '/post' if body else DOCS, headers=h, json=body)",
    ],
)
def test_a_warehouse_helper_sending_a_document_request_is_a_copy(
    gate: ModuleType, call: str
) -> None:
    source = (
        "API = '/api/v1/warehouse'\n"
        "DOCS = '/api/v1/warehouse/documents'\n"
        f'def _receipt(client, h, body, doc_id, doc):\n    {call}\n'
    )

    assert _rules(gate, source, _WAREHOUSE) == ['document-request']
    assert _rules(gate, source, _ELSEWHERE) == ['document-request']


@pytest.mark.parametrize(
    'source, path',
    [
        # the endpoint under test, called by the test itself
        (
            'def test_confirming_twice_is_refused(client, h, doc_id):\n'
            "    client.patch(f'/api/v1/warehouse/documents/{doc_id}/confirm', headers=h)\n",
            _WAREHOUSE,
        ),
        # another endpoint of a document
        (
            'def _start(client, h, doc_id):\n'
            "    return client.post(f'/api/v1/warehouse/documents/{doc_id}/picking/start', headers=h)\n",
            _WAREHOUSE,
        ),
        # another endpoint of a document, its URL kept in a local variable
        (
            'def _cancel(client, h, doc_id):\n'
            "    path = f'/api/v1/warehouse/documents/{doc_id}'\n"
            "    return client.patch(f'{path}/cancel', headers=h)\n",
            _WAREHOUSE,
        ),
        # the shared module itself
        (
            'def create_document(client, headers, payload):\n'
            "    return client.post('/api/v1/warehouse/documents', headers=headers, json=payload)\n",
            'backend/app/modules/warehouse/tests/integration/_documents.py',
        ),
    ],
)
def test_what_is_not_a_document_helper_copy(
    gate: ModuleType, source: str, path: str
) -> None:
    assert _rules(gate, source, path) == []


def test_the_module_testing_guide_teaches_no_copy(gate: ModuleType) -> None:
    """A module author who copies the guide's code passes ``make lint``."""
    root = Path(os.environ.get('INVENTARI_REPO_ROOT', Path(__file__).parents[3]))
    guide = (root / 'docs' / 'MODULE_TESTING_GUIDE.md').read_text(encoding='utf-8')
    blocks = re.findall(r'```python\n(.*?)```', guide, flags=re.DOTALL)

    assert any('auth_headers_for' in block for block in blocks)
    for block in blocks:
        ast.parse(block)
        assert gate.scan(_MODULE_CONFTEST, block) == [], block
