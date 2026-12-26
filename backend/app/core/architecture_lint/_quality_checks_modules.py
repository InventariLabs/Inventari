"""Module-boundary checks: cross-module imports and ``Depends(get_db)`` in
``async def``.
"""

from __future__ import annotations

import ast
import os
from collections.abc import Callable
from pathlib import Path

from app.core.module_safety_analysis import on_module_import_surface

from ._baselines import _load_get_db_baseline
from ._constants import (
    CROSS_MODULE_WHITELIST_MODULES,
    CROSS_MODULE_WHITELIST_SUFFIXES,
    _is_model_file,
    _is_test_file,
    _rel,
    _rel_parts,
)


def _is_cross_module_import_whitelisted(module_path: str) -> bool:
    """Whether a cross-module import targets an approved public API (AGENTS.md,
    Cross-Module API Contracts): ``<module>_api``, ``<module>.exceptions`` or
    ``<module>.schemas``, one module deep, the API file named after its own
    module. Only ``app.modules.*`` paths can match.
    """
    parts = module_path.split('.')
    if len(parts) != 4:
        return False
    if parts[0] != 'app' or parts[1] != 'modules':
        return False
    target, leaf = parts[2], parts[3]
    return (
        leaf in {f'{target}{suffix}' for suffix in CROSS_MODULE_WHITELIST_SUFFIXES}
        or leaf in CROSS_MODULE_WHITELIST_MODULES
    )


def _imported_modules(
    node: ast.Import | ast.ImportFrom,
    package_parts: tuple[str, ...],
    modules_prefix: tuple[str, ...] = ('app', 'modules'),
    *,
    bound_submodule: Callable[[str, str], bool] | None = None,
) -> list[str]:
    """Every absolute module path an import statement names, resolved.

    Relative imports climb against *package_parts* (the importing file's
    package) and are judged only once joined. When the address is the modules
    package (*modules_prefix*) or another module's package, each bound name is
    its own address. ``importlib``, ``__import__`` and ``sys.modules`` are out
    of an AST gate's reach.

    *bound_submodule* says whether a bound name is a child of the package. When
    given, ``from app.core import db_facade`` resolves to the child, so a
    baseline entry for ``app.core`` does not cover every helper in it.
    """
    if isinstance(node, ast.Import):
        return [alias.name for alias in node.names]

    prefix = '.'.join(modules_prefix)

    def address(join_to: list[str]) -> list[str]:
        joined = '.'.join(join_to)
        if joined == prefix:
            # The modules package itself: each bound name is another module.
            return [f'{prefix}.{alias.name}' for alias in node.names]
        if (
            isinstance(node, ast.ImportFrom)
            and len(join_to) == len(modules_prefix) + 1
            and '.'.join(join_to[: len(modules_prefix)]) == prefix
        ):
            # Another module's package: each bound name is judged on its own,
            # so a sanctioned door never covers a private file beside it.
            return [f'{joined}.{alias.name}' for alias in node.names]
        if bound_submodule is not None:
            children = [
                f'{joined}.{alias.name}'
                for alias in node.names
                if bound_submodule(joined, alias.name)
            ]
            if len(children) == len(node.names):
                return children
            return [joined, *children] if children else [joined]
        return [joined]

    level = node.level or 0
    if level == 0:
        if node.module:
            return address(node.module.split('.'))
        return [f'{prefix}.{alias.name}' for alias in node.names]

    up = level - 1
    if up >= len(package_parts):
        return []
    base = list(package_parts[: len(package_parts) - up])
    if node.module:
        return address([*base, *node.module.split('.')])
    # ``from . import x`` / ``from .. import x`` — the base package plus
    # each bound name.
    return ['.'.join([*base, alias.name]) for alias in node.names]


def _check_cross_module_imports(modules_root: Path) -> list[str]:
    """Flag imports from another module that bypass its public API.

    Every name a statement can reach is judged on its own. What the walk cannot
    read (a symlinked directory or broken link, a file that is not valid
    Python) is reported as ``::warning``, never skipped silently.
    """
    errors: list[str] = []
    unread: list[str] = []
    modules_prefix: tuple[str, ...] = ('app', modules_root.name)
    for module_dir in sorted(modules_root.iterdir()):
        if not module_dir.is_dir() or module_dir.name.startswith('_'):
            continue
        for linked in sorted(module_dir.rglob('*')):
            # Not `is_dir()`: a link whose target this process cannot see would
            # drop out of the report.
            if linked.is_symlink() and not linked.is_file():
                target = os.readlink(linked)
                kind = 'symlinked directory' if linked.is_dir() else 'broken symlink'
                unread.append(
                    f'::warning file={_rel(linked)},title=Architecture: tree not read::'
                    f'{linked.relative_to(modules_root)} was not read ({kind} -> '
                    f'{target}). The scan does not follow it; whether what sits behind '
                    f'it belongs to this module is a review call.'
                )
        for py_file in sorted(module_dir.rglob('*.py')):
            if _is_test_file(py_file, modules_root) or '__pycache__' in _rel_parts(
                py_file, modules_root
            ):
                continue
            try:
                tree = ast.parse(py_file.read_text(encoding='utf-8'))
            except (SyntaxError, UnicodeDecodeError) as exc:
                unread.append(
                    f'::warning file={_rel(py_file)},title=Architecture: file not read::'
                    f'{py_file.relative_to(modules_root)} was not read '
                    f'({type(exc).__name__}). A file the parser cannot read is a file '
                    f'this gate did not judge.'
                )
                continue
            rel = py_file.relative_to(modules_root)
            package_parts = (*modules_prefix, *rel.parts[:-1])
            for node in ast.walk(tree):
                if not isinstance(node, (ast.Import, ast.ImportFrom)):
                    continue
                paths = _imported_modules(node, package_parts, modules_prefix)
                for module_path in paths:
                    if not _is_cross_module_reach(
                        module_path, module_dir.name, modules_prefix
                    ):
                        continue
                    if _is_cross_module_import_whitelisted(module_path):
                        continue
                    parts = module_path.split('.')
                    found = _rel(py_file)
                    errors.append(
                        f'::error file={found},line={node.lineno},title=Architecture: cross-module import::'
                        f"Import of '{module_path}' from {module_dir.name} module. "
                        f"Use the target module's public API instead "
                        f'(app.modules.{parts[2]}.{parts[2]}_api).'
                    )
    return errors + unread


def _is_cross_module_reach(
    module_path: str,
    importer: str,
    modules_prefix: tuple[str, ...] = ('app', 'modules'),
) -> bool:
    """True when *module_path* names a package or file of another module.

    The prefix is the checked root's own name: a root mounted as ``plugins``
    reports as ``app.plugins.*``.
    """
    parts = module_path.split('.')
    depth = len(modules_prefix)
    return (
        len(parts) > depth
        and parts[:depth] == list(modules_prefix)
        and parts[depth] != importer
    )


def _is_child_module(app_root: Path, package: str, name: str) -> bool:
    """Whether *name* is a module or package inside *package* on disk; only the
    tree tells a submodule from a symbol of ``__init__``.
    """
    if package != 'app' and not package.startswith('app.'):
        return False
    directory = app_root.joinpath(*package.split('.')[1:])
    return (directory / f'{name}.py').is_file() or (
        directory / name / '__init__.py'
    ).is_file()


def collect_module_surface_imports(
    modules_root: Path,
) -> dict[str, dict[str, tuple[Path, int]]]:
    """Every import a shipped module makes outside the declared module surface,
    as ``{module: {import path: (first file, line)}}``.

    The surface is what ``on_module_import_surface`` tells the install-time scan,
    so the two gates cannot drift. Everything else under ``app.`` counts,
    including another module's public-API door; a sibling path that is not a door
    is ``_check_cross_module_imports``'s. Imports outside ``app.`` are the
    capability map's business. Unparseable files are skipped here (the
    cross-module walk names them).

    A models file naming a Core model under ``if TYPE_CHECKING:`` is not counted.
    """
    modules_prefix: tuple[str, ...] = ('app', modules_root.name)
    modules_package = '.'.join(modules_prefix)
    app_root = modules_root.parent
    found: dict[str, dict[str, tuple[Path, int]]] = {}

    for module_dir in sorted(modules_root.iterdir()):
        if not module_dir.is_dir() or module_dir.name.startswith('_'):
            continue
        # Clean modules get an entry too: the caller reads "module absent" as
        # "the directory is gone".
        module_entries = found.setdefault(module_dir.name, {})
        for py_file in sorted(module_dir.rglob('*.py')):
            if _is_test_file(py_file, modules_root) or '__pycache__' in _rel_parts(
                py_file, modules_root
            ):
                continue
            try:
                tree = ast.parse(py_file.read_text(encoding='utf-8'))
            except (SyntaxError, UnicodeDecodeError):
                continue
            rel = py_file.relative_to(modules_root)
            package_parts = (*modules_prefix, *rel.parts[:-1])
            type_only = _type_only_imports(tree) if _is_model_file(rel) else set()
            for node in ast.walk(tree):
                if not isinstance(node, (ast.Import, ast.ImportFrom)):
                    continue
                for module_path in _imported_modules(
                    node,
                    package_parts,
                    modules_prefix,
                    bound_submodule=lambda base, name: _is_child_module(
                        app_root, base, name
                    ),
                ):
                    if module_path != 'app' and not module_path.startswith('app.'):
                        continue
                    if on_module_import_surface(module_path, module_dir.name):
                        continue
                    if node in type_only and module_path.startswith('app.models.'):
                        continue
                    if module_path.startswith(
                        modules_package + '.'
                    ) and not _is_cross_module_import_whitelisted(module_path):
                        # The cross-module check already refuses it.
                        continue
                    module_entries.setdefault(module_path, (py_file, node.lineno))
    return found


def _type_only_imports(tree: ast.Module) -> set[ast.AST]:
    """The imports in the body of an ``if TYPE_CHECKING:`` block; the ``else``
    branch runs.
    """
    return {
        child
        for node in ast.walk(tree)
        if isinstance(node, ast.If)
        and isinstance(node.test, ast.Name)
        and node.test.id == 'TYPE_CHECKING'
        for child in node.body
        if isinstance(child, (ast.Import, ast.ImportFrom))
    }


def _check_module_import_surface(
    modules_root: Path, baseline: dict[str, set[str]]
) -> list[str]:
    """App imports a shipped module makes outside the SDK, frozen by module in
    ``module_import_surface_baseline.txt``.

    Modules installed from outside may reach only ``app.core.contracts``,
    ``app.core.public_api`` and ``app.core.module_sdk``. A new path or a stale
    entry fails: the list only shrinks.
    """

    live = collect_module_surface_imports(modules_root)
    errors: list[str] = []

    for module in sorted(live):
        allowed = baseline.get(module, set())
        for path in sorted(set(live[module]) - allowed):
            py_file, lineno = live[module][path]
            if path.startswith('app.modules.'):
                remedy = (
                    f'{module} imports {path} from another module. A module '
                    f'takes another module through its public API '
                    f'(app.modules.<other>.<other>_api, .exceptions or '
                    f'.schemas), and a new dependency still needs a written '
                    f'decision: add it to module_import_surface_baseline.txt '
                    f'with the reason it belongs there.'
                )
            else:
                remedy = (
                    f'{module} imports {path}. A module reaches Core through '
                    f'app.core.module_sdk (DTOs and the model base through '
                    f'app.core.contracts, data through app.core.public_api). If the '
                    f'SDK does not export the name, add it there — an additive change '
                    f'the SDK snapshot covers — and import it from the module. Do not '
                    f'add the path to module_import_surface_baseline.txt.'
                )
            errors.append(
                f'::error file={_rel(py_file)},line={lineno},'
                f'title=Architecture: import outside the module SDK::{remedy}'
            )

    for module in sorted(baseline):
        if module not in live:
            errors.append(
                f'::error file=app/core/module_import_surface_baseline.txt,'
                f'title=Architecture: stale module surface entry::'
                f"'{module}' matches no module in app/modules any more. Remove "
                f'its block, then run `--write-baseline-sizes`.'
            )
            continue
        for path in sorted(baseline[module] - set(live[module])):
            errors.append(
                f'::error file=app/core/module_import_surface_baseline.txt,'
                f'title=Architecture: stale module surface entry::'
                f"'{module} -> {path}' matches no import any more. The code it "
                f'described moved to the SDK or was deleted — remove the line, '
                f'then run `--write-baseline-sizes`.'
            )
    return errors


def _check_get_db_in_async_def(api_root: Path) -> list[str]:
    """Detect Depends(get_db) inside async def — must use get_async_db."""
    baseline = _load_get_db_baseline()
    errors = []
    for py_file in api_root.rglob('*.py'):
        if _is_test_file(py_file, api_root):
            continue

        source = py_file.read_text(encoding='utf-8')
        try:
            tree = ast.parse(source, filename=str(py_file))
        except SyntaxError:
            continue

        for node in ast.walk(tree):
            if not isinstance(node, ast.AsyncFunctionDef):
                continue
            for sub in ast.walk(node):
                if (
                    isinstance(sub, ast.Call)
                    and getattr(sub.func, 'id', '') == 'Depends'
                ):
                    for arg in sub.args:
                        if getattr(arg, 'id', '') == 'get_db':
                            rel = py_file.relative_to(Path.cwd())
                            key = f'{rel}::{node.name}'
                            if key in baseline:
                                errors.append(
                                    f'::notice file={rel},line={sub.lineno},title=Architecture: get_db in async def (baseline)::'
                                    f"'Depends(get_db)' used in async def '{node.name}'. "
                                    f'Baselined — needs deeper service-layer refactoring. '
                                    f'See the Sync/Async Rule in backend/AGENTS.md.'
                                )
                            else:
                                errors.append(
                                    f'::error file={rel},line={sub.lineno},title=Architecture: get_db in async def::'
                                    f"'Depends(get_db)' used in async def '{node.name}'. "
                                    f"Use Depends(get_async_db, scope='function') with AsyncSession instead."
                                )
                            break
    return errors
