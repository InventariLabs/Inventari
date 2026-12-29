"""Read access to the list of installed community modules.

The CLI installer (``app.cli._module_meta``) writes ``community_modules.json``.
It is deployment state, so it lives in the git-ignored ``backend/data/``: an
install leaves no modified tracked file to conflict with ``git pull``, and the
list shares a bind mount with the module files.

Services read it through this module, not the private CLI helpers: services may
import core, never the CLI.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import TypedDict, cast

# app/core/module_tracking.py -> parents[2] == backend/ (container: /app/).
_BACKEND_DIR = Path(__file__).resolve().parents[2]
TRACKING_FILE = _BACKEND_DIR / 'data' / 'community_modules.json'
#: Read when the current file is absent; writes go to ``TRACKING_FILE``.
LEGACY_TRACKING_FILE = _BACKEND_DIR / 'community_modules.json'


def tracking_file_to_read() -> Path:
    """The current list, or the one at the legacy path when there is none."""
    if TRACKING_FILE.exists():
        return TRACKING_FILE
    return LEGACY_TRACKING_FILE


class ModuleTrackingEntry(TypedDict, total=False):
    version: str
    source: str
    #: Ref requested at install time (tag or commit); absent for local sources.
    source_rev: str
    #: Commit actually checked out: a tag can be moved, this cannot.
    source_commit: str
    installed_at: str
    has_backend: bool
    #: Whether the frontend half actually landed on this installation.
    has_frontend: bool
    #: Whether the package declares a frontend. Declared but not installed means
    #: the install could not reach the frontend module tree, as opposed to a
    #: module that is headless by design.
    declares_frontend: bool
    requires: list[str]
    inventari_min_version: str
    #: Who signed the package and when the install verified it. An unsigned
    #: install has an explicit null ``signature_verified_at``: ``manage.py module
    #: list --json`` prints it, the HTTP API leaves the field out.
    signature_status: str
    signature_key_id: str
    #: Whether the key that verified was one the release ships. Read it through
    #: ``shipped_module_keys.signature_authority``: the key may be withdrawn since.
    signature_certified: bool
    signature_verified_at: str | None
    #: Set by ``module upgrade``: the version replaced, and when. Tells an
    #: upgraded installation, which holds older data, from a fresh one.
    previous_version: str
    upgraded_at: str


def load_module_tracking() -> dict[str, ModuleTrackingEntry]:
    """The tracked community modules, ``{}`` when the file is missing or corrupt.

    Best-effort: a bad tracking file must not block core functionality.
    """
    path = tracking_file_to_read()
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, json.JSONDecodeError):
        return {}
    if not isinstance(data, dict):
        return {}
    modules = data.get('modules', {})
    if not isinstance(modules, dict):
        return {}
    return cast('dict[str, ModuleTrackingEntry]', modules)
