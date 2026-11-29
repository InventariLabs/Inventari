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
* ``document-request`` -- a helper or fixture in any backend test that
  creates, confirms or completes a warehouse document by calling the endpoint
  itself. Use ``create_document``, ``confirm_document``,
  ``complete_document``, ``ask_to_confirm``, ``ask_to_complete`` or
  ``run_document`` from the warehouse suite's ``_documents`` module. A test
  that is about one of those endpoints sends its own request.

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
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import NamedTuple

_ROOT = Path(__file__).resolve().parents[2]

_BACKEND_TEST = re.compile(
    r'^backend/(?:tests/.+|app/(?:.+/)?tests/.+|app/(?:.+/)?test_[^/]+|conftest)\.py$'
)
_ROOT_CONFTEST = 'backend/conftest.py'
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


def _starts_bearer(node: ast.AST) -> bool:
    if isinstance(node, ast.Constant):
        return str(node.value).startswith('Bearer ')
    return (
        isinstance(node, ast.JoinedStr)
        and bool(node.values)
        and _starts_bearer(node.values[0])
    )


def _builds_bearer(node: ast.AST) -> bool:
    """Whether *node* spells a ``Bearer`` header: f-string, ``+``, ``%`` or format."""
    if isinstance(node, ast.JoinedStr):
        return _starts_bearer(node)
    if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Mod)):
        return _starts_bearer(node.left)
    return (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr == 'format'
        and _starts_bearer(node.func.value)
    )


#: What a name was assigned, for every assignment the scope makes to it.
_Names = dict[str, list[ast.expr]]


def _bind(names: _Names, target: ast.expr, value: ast.expr) -> None:
    if isinstance(target, ast.Name):
        names.setdefault(target.id, []).append(value)
    elif (
        isinstance(target, ast.Tuple)
        and isinstance(value, ast.Tuple)
        and len(target.elts) == len(value.elts)
    ):
        for inner_target, inner_value in zip(target.elts, value.elts, strict=True):
            _bind(names, inner_target, inner_value)


def _assignments(nodes: Iterable[ast.AST]) -> _Names:
    """What *nodes* assign, a loop over a literal binding each of its items."""
    names: _Names = {}
    for node in nodes:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                _bind(names, target, node.value)
        elif isinstance(node, ast.AnnAssign) and node.value is not None:
            _bind(names, node.target, node.value)
        elif isinstance(node, ast.For) and isinstance(node.iter, (ast.Tuple, ast.List)):
            for item in node.iter.elts:
                _bind(names, node.target, item)
    return names


def _url_shapes(node: ast.AST, names: _Names, depth: int = 0) -> set[str]:
    """Every URL *node* can spell, ``{}`` for each part only known at run time.

    A name resolves through what the scope assigned it, string concatenation
    and f-strings through their parts, a condition to either of its URLs.
    """
    if depth > 8:
        return {'{}'}
    if isinstance(node, ast.Constant):
        return {str(node.value)}
    if isinstance(node, ast.IfExp):
        return _url_shapes(node.body, names, depth + 1) | _url_shapes(
            node.orelse, names, depth + 1
        )
    if isinstance(node, ast.FormattedValue):
        return _url_shapes(node.value, names, depth + 1)
    if isinstance(node, ast.Name) and node.id in names:
        return set().union(
            *(_url_shapes(value, names, depth + 1) for value in names[node.id])
        )
    if isinstance(node, ast.JoinedStr):
        parts = [_url_shapes(value, names, depth + 1) for value in node.values]
    elif isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        parts = [
            _url_shapes(node.left, names, depth + 1),
            _url_shapes(node.right, names, depth + 1),
        ]
    else:
        return {'{}'}
    shapes = {''}
    for part in parts:
        shapes = {head + tail for head in shapes for tail in part}
    return shapes


def _document_request(node: ast.AST, names: _Names) -> bool:
    """Whether *node* creates, confirms or completes a warehouse document."""
    if not (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr in ('post', 'patch')
        and node.args
    ):
        return False
    urls = _url_shapes(node.args[0], names)
    if node.func.attr == 'post':
        return _COLLECTION in urls
    return bool(urls & {f'{_COLLECTION}/{{}}/confirm', f'{_COLLECTION}/{{}}/complete'})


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
    module_names = _assignments(tree.body)
    sends_documents = path != _DOCUMENTS_HELPER
    for func in ast.walk(tree):
        if not isinstance(func, _FUNCS) or not _is_helper(func):
            continue
        if func.name == 'h' and _is_fixture(func) and path != _ROOT_CONFTEST:
            copies.append(Copy(path, func.lineno, 'h-fixture', func.name))
        own = list(_own_nodes(func))
        if func.name not in _AUTH_NAMES and any(_builds_bearer(n) for n in own):
            copies.append(Copy(path, func.lineno, 'auth-header', func.name))
        names = {**module_names, **_assignments(own)}
        if sends_documents and any(_document_request(n, names) for n in own):
            copies.append(Copy(path, func.lineno, 'document-request', func.name))
    return sorted(copies)


_ADVICE = {
    'auth-header': 'sign the request in with auth_headers_for(user) or bearer(token) '
    'from app.core.testing',
    'h-fixture': 'the root conftest already provides h',
    'document-request': 'send it through create_document, confirm_document, '
    'complete_document, ask_to_confirm, ask_to_complete or run_document from '
    "the warehouse suite's _documents module",
}


def tracked_tests() -> dict[str, str]:
    """Every tracked backend test file, conftest files included, by path."""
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
        copy for path, text in tracked_tests().items() for copy in scan(path, text)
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
