"""An endpoint that touches the database must hold the tenant in its hand.

An endpoint taking a database session must use, in its body, something that
carries the tenant. This does not prove the query is filtered (a service does
that), but without a carrier nothing can scope.

A module's declared public router (``define_module(public_router=…)`` or
``register_public_routes``) is global by design and skipped: those endpoints
take the organization from their token. Other global endpoints (superuser
views, anything before a session exists) are listed in the baseline.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path

from ._constants import _is_test_file, _rel, _rel_parts
from ._run_cache import once_per_run

#: Names that carry the tenant into delegated work. ``current_user``/
#: ``user_context`` do it indirectly (the service reads ``organization_id``).
_TENANT_CARRIERS = (
    'require_org',
    'organization_id',
    '_require_org_id',
    'org_id',
    'user_storage_ids',
    'tenant_session',
    'current_user',
    'user_context',
    'ctx',
)

#: Signature text meaning "this endpoint uses the database".
_SESSION_HINTS = ('AsyncSession', 'Session', 'get_async_db', 'get_db')

_HTTP_METHODS = frozenset({'get', 'post', 'put', 'patch', 'delete'})


def _is_endpoint(node: ast.AST) -> bool:
    """A function routed by FastAPI: ``@router.get(...)`` and friends."""
    if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
        return False
    for decorator in node.decorator_list:
        func = decorator.func if isinstance(decorator, ast.Call) else decorator
        if isinstance(func, ast.Attribute) and func.attr in _HTTP_METHODS:
            return True
    return False


def _takes_session(node: ast.FunctionDef | ast.AsyncFunctionDef) -> bool:
    signature = ast.unparse(node.args)
    return any(hint in signature for hint in _SESSION_HINTS)


#: ``actor_user_id=current_user.id`` only names the journal actor, not the
#: organization, so it does not count as a carrier.
_JOURNAL_ACTOR = re.compile(r'actor_user_id=(?:current_user|user_context|ctx)\.id\b')


def _uses_a_carrier(node: ast.FunctionDef | ast.AsyncFunctionDef) -> bool:
    """Whether the body names a carrier.

    The signature is no evidence: a declared, unused ``current_user`` is what
    forgotten scoping looks like.
    """
    body = '\n'.join(ast.unparse(statement) for statement in node.body)
    body = _JOURNAL_ACTOR.sub('', body)
    return any(carrier in body for carrier in _TENANT_CARRIERS)


def _declared_public_names(tree: ast.Module) -> set[str]:
    """The names ``module.py`` hands the platform as its public router."""
    names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            names.update(
                keyword.value.id
                for keyword in node.keywords
                if keyword.arg == 'public_router'
                and isinstance(keyword.value, ast.Name)
            )
        elif (
            isinstance(node, ast.FunctionDef) and node.name == 'register_public_routes'
        ):
            names.update(
                child.value.id
                for child in ast.walk(node)
                if isinstance(child, ast.Return) and isinstance(child.value, ast.Name)
            )
    return names


def _public_routers(app_root: Path) -> set[tuple[Path, str]]:
    """``(file, variable)`` of every router a module declares as public.

    Followed to the file that builds it: ``module.py`` itself or a sibling it
    imports from (``from .router_public import x``).
    """

    routers: set[tuple[Path, str]] = set()
    for module_py in sorted(app_root.glob('modules/*/module.py')):
        try:
            tree = ast.parse(module_py.read_text(encoding='utf-8'))
        except (SyntaxError, OSError, UnicodeDecodeError, ValueError):
            continue
        declared = _declared_public_names(tree)
        sources = {name: (module_py, name) for name in declared}
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.level == 1 and node.module:
                source = module_py.parent.joinpath(*node.module.split('.'))
                for alias in node.names:
                    name = alias.asname or alias.name
                    if name in declared:
                        sources[name] = (source.with_suffix('.py'), alias.name)
        routers.update(sources.values())
    return routers


def _routed_on(node: ast.FunctionDef | ast.AsyncFunctionDef) -> set[str]:
    """The router variables an endpoint is decorated with."""
    names = set()
    for decorator in node.decorator_list:
        func = decorator.func if isinstance(decorator, ast.Call) else decorator
        if (
            isinstance(func, ast.Attribute)
            and func.attr in _HTTP_METHODS
            and isinstance(func.value, ast.Name)
        ):
            names.add(func.value.id)
    return names


@once_per_run
def collect_unscoped_endpoints(app_root: Path) -> dict[str, tuple[Path, int]]:
    """``{key: (file, line)}`` for endpoints with no carrier in the body."""
    found: dict[str, tuple[Path, int]] = {}
    public = _public_routers(app_root)
    for tree_name in ('api', 'modules'):
        root = app_root / tree_name
        if not root.is_dir():
            continue
        for py_file in sorted(root.rglob('*.py')):
            parts = _rel_parts(py_file, app_root)
            if _is_test_file(py_file, app_root) or '__pycache__' in parts:
                continue
            try:
                tree = ast.parse(py_file.read_text(encoding='utf-8'))
            except (SyntaxError, OSError, UnicodeDecodeError, ValueError):
                continue
            for node in ast.walk(tree):
                if not _is_endpoint(node):
                    continue
                assert isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
                if not _takes_session(node) or _uses_a_carrier(node):
                    continue
                routers = _routed_on(node)
                if routers and all((py_file, name) in public for name in routers):
                    continue
                found[f'{_rel(py_file)}::{node.name}'] = (py_file, node.lineno)
    return found


def _check_request_scope(app_root: Path, baseline: set[str] | None = None) -> list[str]:
    """Emit ``::error`` for a new endpoint that cannot scope its own work."""
    baseline = baseline or set()
    errors: list[str] = []
    for key, (py_file, line) in sorted(collect_unscoped_endpoints(app_root).items()):
        name = key.rsplit('::', 1)[1]
        severity = 'notice' if key in baseline else 'error'
        errors.append(
            f'::{severity} file={_rel(py_file)},line={line},'
            f'title=Architecture: endpoint without a tenant::'
            f'{name}() takes a database session and never touches the '
            f'organization — no require_org, no organization_id, not even '
            f'current_user passed on. Scope it, or add it to '
            f'app/core/request_scope_baseline.txt if it is global by '
            f"design (superuser, pre-login). A module's login-free endpoint "
            f'goes on the router the module declares as public.'
        )
    return errors
