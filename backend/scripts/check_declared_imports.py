"""Fail when a file under ``app/`` imports a package pyproject does not declare.

A package that arrives only transitively (``cryptography`` through google-auth)
installs fine and can vanish with its parent, so the question is whether a
*declared* dependency owns each imported top-level name. ``importlib.metadata``
answers it, so this runs inside the backend environment.

The suite's files under ``app/`` may import anything declared,
``[project].dependencies`` and the groups. Every other file ships in the image
(``uv export --frozen --no-dev``) and may import ``[project].dependencies`` only,
or it fails at start.

A name that resolves to a file or directory next to ``pyproject.toml``
(``seed_demo_data``, ``shell``) is a module of this repository.
"""

from __future__ import annotations

import ast
import re
import sys
import tomllib
from collections import defaultdict
from importlib import metadata
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
PYPROJECT = BACKEND_DIR / 'pyproject.toml'
APP_DIR = BACKEND_DIR / 'app'
STDLIB = frozenset(sys.stdlib_module_names)
# The one file outside a ``tests/`` directory that belongs to the suite: the pytest
# plugin modules load into their own test runs.
TEST_SUPPORT_FILES = frozenset({'app/core/module_test_plugin.py'})


def _normalise(name: str) -> str:
    """PEP 503: ``PyJWT`` and ``pyjwt`` are one distribution, spelled once."""
    return re.sub(r'[-_.]+', '-', name).lower()


def _requirement_name(requirement: str) -> str:
    """``typer[all]>=0.27.1`` → ``typer``: the name ends at the first marker."""
    match = re.match(r'[A-Za-z0-9][A-Za-z0-9._-]*', requirement.strip())
    if match is None:  # a requirement is written as words or not at all
        raise ValueError(f'cannot read a distribution name from {requirement!r}')
    return match.group(0)


def is_test_file(relative: str) -> bool:
    """Whether a path (relative to ``backend/``) belongs to the suite, not the image."""
    path = Path(relative)
    return (
        'tests' in path.parts
        or path.name == 'conftest.py'
        or relative in TEST_SUPPORT_FILES
    )


def declared_distributions(
    pyproject: Path = PYPROJECT, *, runtime_only: bool = False
) -> set[str]:
    """Every distribution the file declares, extras and pins stripped.

    ``runtime_only`` leaves the dependency groups out: what the production image has.
    """
    data = tomllib.loads(pyproject.read_text(encoding='utf-8'))
    raw = list(data['project']['dependencies'])
    if not runtime_only:
        for group in data.get('dependency-groups', {}).values():
            raw.extend(dep for dep in group if isinstance(dep, str))
    return {_normalise(_requirement_name(dep)) for dep in raw}


def imported_top_levels(
    app_dir: Path = APP_DIR, *, tests: bool | None = None
) -> dict[str, list[str]]:
    """Absolute top-level names imported under ``app_dir``, with their files.

    ``tests`` narrows the scan to the suite's files (``True``) or those that ship
    in the image (``False``); ``None`` reads both. Relative imports and ``app``
    are the repository's own.
    """
    found: dict[str, list[str]] = defaultdict(list)
    for path in sorted(app_dir.rglob('*.py')):
        tree = ast.parse(path.read_text(encoding='utf-8'), filename=str(path))
        relative = str(path.relative_to(app_dir.parent))
        if tests is not None and is_test_file(relative) != tests:
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                names = [] if node.level or node.module is None else [node.module]
            else:
                continue
            for name in names:
                found[name.split('.')[0]].append(relative)
    return dict(found)


def undeclared_imports(
    imported: dict[str, list[str]],
    declared: set[str],
    owners: dict[str, set[str]],
    backend_dir: Path = BACKEND_DIR,
) -> list[str]:
    """The top-level names nothing declared provides, each with its files.

    ``owners`` maps a top-level name to the normalised names of the distributions
    that installed it.
    """
    problems = []
    for name, files in sorted(imported.items()):
        if name in STDLIB:  # no requirement to write for what ships with Python
            continue
        if owners.get(name, set()) & declared:
            continue
        if (backend_dir / f'{name}.py').is_file() or (backend_dir / name).is_dir():
            continue  # a module of this repository, on sys.path beside pyproject.toml
        problems.append(f'{name} ({", ".join(sorted(set(files)))})')
    return problems


def installed_owners() -> dict[str, set[str]]:
    """Which distributions own each top-level name, in this environment."""
    return {
        top: {_normalise(dist) for dist in dists if dist}
        for top, dists in metadata.packages_distributions().items()
    }


def main() -> int:
    owners = installed_owners()
    imported = imported_top_levels()
    problems = undeclared_imports(
        imported_top_levels(tests=True), declared_distributions(), owners
    ) + undeclared_imports(
        imported_top_levels(tests=False),
        declared_distributions(runtime_only=True),
        owners,
    )
    if problems:
        print(
            'Undeclared imports under app/ — no dependency declared in '
            'pyproject.toml provides them (outside tests only [project].dependencies '
            'counts: the production image has no dependency group):\n  '
            + '\n  '.join(problems),
            file=sys.stderr,
        )
        return 1
    print(
        f'{len(imported)} top-level names imported under app/, '
        'each owned by a declared dependency.'
    )
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
