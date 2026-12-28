"""Metadata parsing, validation, and tracking helpers for community modules."""

import json
import os
import re
from pathlib import Path
from typing import TypedDict

import yaml  # type: ignore[import-untyped]

from app.core.logging import get_logger
from app.core.module_manifest_schema import MODULE_NAME_PATTERN
from app.core.module_tracking import (
    LEGACY_TRACKING_FILE,
    TRACKING_FILE,
    ModuleTrackingEntry,
)
from app.core.operator_error import OperatorError

logger = get_logger(__name__)

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------


def _get_reserved_module_names() -> frozenset[str]:
    """Names a community module may not be installed under.

    Everything the repository answers to with code
    (``module_safety.reserved_module_names``). URL prefixes of core routes are
    reserved too, but only discovery refuses them: the CLI has no built router.
    """
    from app.core.module_safety import reserved_module_names

    return reserved_module_names()


def _reserved_name_refusal(name: str) -> str | None:
    """Why a community module may not be called *name*, or ``None``.

    One wording for ``module install``, ``module validate`` and the scaffold.
    """
    from app.core.module_safety import reserved_name_reason

    if name not in _get_reserved_module_names():
        return None
    reason = reserved_name_reason(name) or 'the core answers to it with code of its own'
    return f"'{name}' is reserved: {reason}. A community module cannot take that name."


# The same name rule manifest.json applies; module.yaml is read first.
_VALID_NAME_RE = re.compile(MODULE_NAME_PATTERN)


def _unmet_requirements(
    requires: list[str], tracking: dict, modules_dir: Path
) -> list[str]:
    """The names in *requires* this installation has no module for.

    A module directory, a tracking entry, an always-on feature (``items``, …) or a
    virtual module answers for a name, as in
    ``ModuleRegistry._validate_dependencies``.
    """
    from app.core.module_safety import (
        ALWAYS_ON_MODULES,
        VIRTUAL_TOGGLEABLE_MODULES,
    )

    return [
        dep
        for dep in requires
        if dep not in ALWAYS_ON_MODULES | VIRTUAL_TOGGLEABLE_MODULES
        and not (modules_dir / dep).exists()
        and dep not in tracking
    ]


def _resolve_project_dirs() -> tuple[Path, Path, Path]:
    """Return (project_root, backend_modules_dir, frontend_modules_dir).

    Supports the repo root on the host, and the backend container (/app =
    backend/), where the frontend tree is reachable only through the dev compose
    bind mount named in INVENTARI_FRONTEND_MODULES_DIR; without it an install lands
    only half of a module.

    INVENTARI_PROJECT_ROOT overrides the detection wholesale,
    INVENTARI_FRONTEND_MODULES_DIR just the frontend half.
    """
    env_root = os.environ.get('INVENTARI_PROJECT_ROOT')
    if env_root:
        project_root = Path(env_root).expanduser().resolve()
        backend_modules = project_root / 'backend' / 'app' / 'modules'
        frontend_modules = project_root / 'frontend' / 'src' / 'modules'
    else:
        # Heuristic: walk up from this file (app/cli/) until we find both backend/ and frontend/
        candidate = Path(__file__).parent
        for _ in range(6):
            candidate = candidate.parent
            if (candidate / 'backend').exists() and (candidate / 'frontend').exists():
                project_root = candidate
                backend_modules = project_root / 'backend' / 'app' / 'modules'
                frontend_modules = project_root / 'frontend' / 'src' / 'modules'
                break
        else:
            # Fallback: inside the backend container (/app = backend/). The frontend
            # path exists only when mounted there.
            project_root = Path('/app')
            backend_modules = project_root / 'app' / 'modules'
            frontend_modules = project_root.parent / 'frontend' / 'src' / 'modules'

    mounted_frontend = os.environ.get('INVENTARI_FRONTEND_MODULES_DIR')
    if mounted_frontend:
        frontend_modules = Path(mounted_frontend).expanduser().resolve()

    return project_root, backend_modules, frontend_modules


_PROJECT_ROOT, BACKEND_MODULES_DIR, FRONTEND_MODULES_DIR = _resolve_project_dirs()

# app.core.module_tracking owns the location; kept as a global here because tests
# monkeypatch ``_module_meta.TRACKING_FILE``, read at call time.


# ---------------------------------------------------------------------------
# Data types
# ---------------------------------------------------------------------------


class ModuleYaml(TypedDict):
    name: str
    version: str
    inventari_min_version: str
    author: str
    description: str
    license: str
    homepage: str
    requires: list[str]
    components: dict[str, bool]


# Defined in app.core.module_tracking so services never import CLI internals;
# re-exported for backward compatibility.
TrackingEntry = ModuleTrackingEntry


# ---------------------------------------------------------------------------
# Tracking file helpers
# ---------------------------------------------------------------------------


def _load_tracking() -> dict[str, TrackingEntry]:
    # Fall back to the legacy path, so an installation keeping its list there still
    # knows those modules.
    path = TRACKING_FILE if TRACKING_FILE.exists() else LEGACY_TRACKING_FILE
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
        return data.get('modules', {})
    except (OSError, json.JSONDecodeError):  # the tracking file is best-effort
        return {}


def _save_tracking(modules: dict[str, TrackingEntry]) -> None:
    # Deployment state, not in the repository: a fresh checkout lacks the directory.
    TRACKING_FILE.parent.mkdir(parents=True, exist_ok=True)
    TRACKING_FILE.write_text(
        json.dumps({'modules': modules}, indent=2, ensure_ascii=False) + '\n',
        encoding='utf-8',
    )


# ---------------------------------------------------------------------------
# module.yaml parsing & validation
# ---------------------------------------------------------------------------


def _parse_module_yaml(source_dir: Path) -> ModuleYaml:
    """Parse and validate module.yaml from *source_dir*. Raises ValueError on invalid content."""
    yaml_path = source_dir / 'module.yaml'
    if not yaml_path.exists():
        raise OperatorError(f'module.yaml not found in {source_dir}')

    try:
        raw = yaml.safe_load(yaml_path.read_text(encoding='utf-8'))
    except yaml.YAMLError as exc:
        raise OperatorError(f'module.yaml is not valid YAML: {exc}') from exc

    if not isinstance(raw, dict):
        raise OperatorError('module.yaml must be a YAML mapping.')

    name = raw.get('name', '')
    version = raw.get('version', '')

    if not isinstance(name, str) or not _VALID_NAME_RE.match(name):
        raise OperatorError(
            f"module.yaml 'name' must match ^[a-z][a-z0-9_]*$, got: {name!r}"
        )

    if not isinstance(version, str) or not version:
        raise OperatorError("module.yaml 'version' must be a non-empty string.")

    components = raw.get('components', {})
    if not isinstance(components, dict):
        raise OperatorError("module.yaml 'components' must be a mapping.")

    return ModuleYaml(
        name=name,
        version=str(version),
        inventari_min_version=str(raw.get('inventari_min_version', '')),
        author=str(raw.get('author', 'unknown')),
        description=str(raw.get('description', '')),
        license=str(raw.get('license', '')),
        homepage=str(raw.get('homepage', '')),
        requires=list(raw.get('requires', [])),
        components={
            'backend': bool(components.get('backend', True)),
            'frontend': bool(components.get('frontend', True)),
        },
    )


# ---------------------------------------------------------------------------
# Restart instructions
# ---------------------------------------------------------------------------

#: The compose file a production installation runs, as DEPLOYMENT.md spells it.
PRODUCTION_COMPOSE_FILE = 'docker-compose.prod.yml'


def uses_production_compose() -> bool:
    """Whether this process runs on a ``docker-compose.prod.yml`` installation.

    That file sets ``INVENTARI_DEPLOYMENT=production`` on the backend; ``DEBUG``
    cannot answer, as the shipped development ``.env`` sets ``DEBUG=false`` too.
    Read on every call, not at import.
    """
    return os.environ.get('INVENTARI_DEPLOYMENT', '').strip().lower() == 'production'


def uses_published_images() -> bool:
    """Whether the screens here are compiled into a published image.

    ``docker-compose.images.yml`` sets it. ``scripts/module.sh`` then does what a
    build from source does with a module's screens.
    """
    return os.environ.get('INVENTARI_PUBLISHED_IMAGES', '').strip().lower() == 'true'


def run_by_module_script() -> bool:
    """Whether ``scripts/module.sh`` is running this command."""
    return os.environ.get('INVENTARI_MODULE_SCRIPT') == '1'


def compose_command() -> str:
    """The compose invocation the next-step commands must use here.

    A bare ``docker compose`` on a production host picks up the development file,
    unless ``.env`` names the files, as on the published images.
    """
    if uses_production_compose() and not uses_published_images():
        return f'docker compose -f {PRODUCTION_COMPOSE_FILE}'
    return 'docker compose'


def deployment_steps(*, backend: bool, frontend: bool) -> list[str]:
    """The host commands that make a module change take effect here.

    Development needs a restart of each service. Production mounts the backend
    module tree but bakes the frontend into its nginx image (no npm), so screens
    need an image rebuild. On the published images the script that runs the
    command does both.
    """
    if uses_published_images():
        return []
    compose = compose_command()
    steps: list[str] = []
    if backend:
        steps.append(f'{compose} restart backend')
    if frontend:
        steps.append(
            f'{compose} build frontend && {compose} up -d frontend'
            if uses_production_compose()
            else f'{compose} restart frontend'
        )
    return steps


#: Where the production compose file mounts the two module trees in the backend
#: container; the host directories belong to whoever cloned the checkout.
MODULE_TREE_MOUNTS = ('/app/app/modules', '/frontend-modules')


def module_tree_permissions_command() -> str:
    """The host command that lets the container's user write the module trees.

    The checkout belongs to whoever cloned it (``root`` included) while the
    installer runs as ``appuser`` (uid 1000). Access is granted through the group,
    not by changing the owner, so the deployment's git operations keep working.
    Root is used only for the two metadata changes.
    """
    compose = compose_command()
    mounts = ' '.join(MODULE_TREE_MOUNTS)
    return (
        f'{compose} exec --user root backend sh -c '
        f"'chgrp -R appuser {mounts} && chmod -R g+rwX {mounts}'"
    )


# ---------------------------------------------------------------------------
# Safety validation (delegates to module_registry internals)
# ---------------------------------------------------------------------------


def _run_ast_validation(module_dir: Path) -> list[str]:
    """Run the same AST safety checks as module_registry on *module_dir*.

    Returns a list of violation strings (empty = clean).
    """
    from app.cli.module_validator import validate_manifest, validate_safety
    from app.core.module_manifest_schema import ModuleManifest

    declared_caps: list[str] = []
    try:
        manifest = ModuleManifest.load(module_dir)
        declared_caps = [str(c) for c in manifest.capabilities]
    except (FileNotFoundError, ValueError, TypeError, json.JSONDecodeError) as exc:
        logger.warning(
            'manifest.json unreadable for %s; declared_caps left empty',
            module_dir,
            exc_info=exc,
        )

    errors = validate_manifest(module_dir)
    errors += validate_safety(module_dir, declared_caps)
    return errors
