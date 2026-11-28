#!/usr/bin/env python3
"""Gate: a test helper that already exists once is not written again.

The backend tests sign requests in, build their module objects and take
warehouse documents through their states in one shared place each. A private
copy of any of them works on the day it is written and drifts after: a copy
of the sign-in helper puts claims into the token the application never
reads, and a change to the document endpoints has to be made again in every
helper that calls them. Three rules keep the copies out:

* ``auth-header`` -- a helper or fixture in a test file that builds a
  ``Bearer`` header itself, or a function named ``_auth``, ``_headers`` or
  ``_auth_headers``. Use ``auth_headers_for(user)`` (a row or its id) or
  ``bearer(token)`` from ``app.core.testing``. A test of the authentication
  layer may spell its header out in the test body, where the header is
  the subject.
* ``h-fixture`` -- a fixture named ``h`` anywhere but ``backend/conftest.py``,
  which hands every suite the same ``ModuleTestHelper``.
* ``document-request`` -- a helper or fixture in the warehouse tests that
  creates, confirms or completes a document by calling the endpoint itself.
  Use ``create_document``, ``confirm_document``, ``complete_document``,
  ``ask_to_confirm``, ``ask_to_complete`` or ``run_document`` from the suite's
  ``_documents`` module. A test that is
  about one of those endpoints sends its own request.

A helper is any function whose name does not start with ``test``; a helper
nested inside a test counts as a helper. Tracked files only.

Standard library only: it runs on the host, where ``make lint`` lives.

    python3 backend/scripts/check_test_helper_copies.py
"""

from __future__ import annotations

import ast
import re
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import NamedTuple

_ROOT = Path(__file__).resolve().parents[2]

_BACKEND_TEST = re.compile(
    r'^backend/(?:tests/.+|app/(?:.+/)?tests/.+|app/(?:.+/)?test_[^/]+|conftest)\.py$'
)
_ROOT_CONFTEST = 'backend/conftest.py'
_WAREHOUSE_TESTS = 'backend/app/modules/warehouse/tests/'
_DOCUMENTS_HELPER = 'backend/app/modules/warehouse/tests/integration/_documents.py'
_COLLECTION = '/api/v1/warehouse/documents'
_AUTH_NAMES = frozenset({'_auth', '_headers', '_auth_headers'})
_FUNCS = (ast.FunctionDef, ast.AsyncFunctionDef)


class Copy(NamedTuple):
    path: str
    line: int
    rule: str
    name: str


def _is_helper(func: ast.FunctionDef | ast.AsyncFunctionDef) -> bool:
    return not func.name.startswith('test')


def _is_fixture(func: ast.FunctionDef | ast.AsyncFunctionDef) -> bool:
    return any('fixture' in ast.unparse(d) for d in func.decorator_list)


def _own_nodes(func: ast.AST) -> Iterator[ast.AST]:
    """The nodes of *func*'s body, not descending into functions defined in it."""
    stack = list(ast.iter_child_nodes(func))
    while stack:
        node = stack.pop()
        if isinstance(node, _FUNCS):
            continue
        yield node
        stack.extend(ast.iter_child_nodes(node))


def _builds_bearer(node: ast.AST) -> bool:
    if not isinstance(node, ast.JoinedStr) or not node.values:
        return False
    first = node.values[0]
    return isinstance(first, ast.Constant) and str(first.value).startswith('Bearer ')


def _string_constants(tree: ast.Module) -> dict[str, str]:
    constants: dict[str, str] = {}
    for node in tree.body:
        if (
            isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and isinstance(node.value, ast.Constant)
            and isinstance(node.value.value, str)
        ):
            constants[node.targets[0].id] = node.value.value
    return constants


def _url_shape(node: ast.AST, constants: dict[str, str]) -> str | None:
    """The URL *node* spells, ``{}`` for each interpolated part; None if unknown."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.Name):
        return constants.get(node.id)
    if isinstance(node, ast.JoinedStr):
        parts = []
        for value in node.values:
            if isinstance(value, ast.Constant):
                parts.append(str(value.value))
            elif isinstance(value, ast.FormattedValue):
                inner = value.value
                if isinstance(inner, ast.Name) and inner.id in constants:
                    parts.append(constants[inner.id])
                else:
                    parts.append('{}')
        return ''.join(parts)
    return None


def _document_request(node: ast.AST, constants: dict[str, str]) -> bool:
    """Whether *node* creates, confirms or completes a warehouse document."""
    if not (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr in ('post', 'patch')
        and node.args
    ):
        return False
    url = _url_shape(node.args[0], constants)
    if url is None:
        return False
    if node.func.attr == 'post':
        return url == _COLLECTION
    return url in (f'{_COLLECTION}/{{}}/confirm', f'{_COLLECTION}/{{}}/complete')


def scan(path: str, text: str) -> list[Copy]:
    """Every helper copy in one backend test file."""
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return []
    copies: list[Copy] = []
    for node in tree.body:
        if isinstance(node, _FUNCS) and node.name in _AUTH_NAMES:
            copies.append(Copy(path, node.lineno, 'auth-header', node.name))
    constants = _string_constants(tree)
    in_warehouse = path.startswith(_WAREHOUSE_TESTS) and path != _DOCUMENTS_HELPER
    for func in ast.walk(tree):
        if not isinstance(func, _FUNCS) or not _is_helper(func):
            continue
        if func.name == 'h' and _is_fixture(func) and path != _ROOT_CONFTEST:
            copies.append(Copy(path, func.lineno, 'h-fixture', func.name))
        own = list(_own_nodes(func))
        if func.name not in _AUTH_NAMES and any(_builds_bearer(n) for n in own):
            copies.append(Copy(path, func.lineno, 'auth-header', func.name))
        if in_warehouse and any(_document_request(n, constants) for n in own):
            copies.append(Copy(path, func.lineno, 'document-request', func.name))
    return sorted(copies)


_ADVICE = {
    'auth-header': 'sign the request in with auth_headers_for(user) or bearer(token) '
    'from app.core.testing',
    'h-fixture': 'the root conftest already provides h',
    'document-request': 'send it through create_document, confirm_document, '
    'complete_document, ask_to_confirm, ask_to_complete or run_document from '
    "the suite's _documents module",
}


def _tracked_tests() -> dict[str, str]:
    listed = subprocess.run(
        ['git', 'ls-files', '-z', 'backend'],
        cwd=_ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split('\0')
    return {
        path: (_ROOT / path).read_text(encoding='utf-8')
        for path in listed
        if _BACKEND_TEST.match(path) and (_ROOT / path).is_file()
    }


def main() -> int:
    copies = [
        copy for path, text in _tracked_tests().items() for copy in scan(path, text)
    ]
    for copy in copies:
        print(
            f'{copy.path}:{copy.line}: {copy.name} is a copy of a shared test '
            f'helper ({copy.rule}) -- {_ADVICE[copy.rule]}'
        )
    if copies:
        print(f'\n{len(copies)} copied test helper(s).', file=sys.stderr)
        return 1
    print('No copied test helpers.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
