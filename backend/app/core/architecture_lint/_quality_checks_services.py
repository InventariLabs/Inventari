"""Guardrail: the escape-hatch marker must not appear in Core ``app/services/``.

``# architecture: allow_direct_db_access`` is for module code that needs
read-only Core table access CoreAPI does not offer. Core services write to Core
models legitimately, so there it claims read-only analytics for a file that may
write. Only a marker at the start of a line counts.
"""

from __future__ import annotations

import re
from pathlib import Path

from ._constants import _is_test_file, _rel_parts

# Reserved for module code.
ESCAPE_HATCH_MARKER = '# architecture: allow_direct_db_access'

# Only at the start of a line: a marker inside prose is not a directive.
_MARKER_LINE_RE = re.compile(r'^[ \t]*' + re.escape(ESCAPE_HATCH_MARKER), re.M)


def _check_services_escape_hatch_marker(services_root: Path) -> list[str]:
    """One ``::error`` per ``app/services/**/*.py`` (tests excluded) carrying the
    marker at the start of a line.
    """
    if not services_root.is_dir():
        return []
    errors: list[str] = []
    for py_file in services_root.rglob('*.py'):
        if _is_test_file(py_file, services_root) or '__pycache__' in _rel_parts(
            py_file, services_root
        ):
            continue
        try:
            source = py_file.read_text(encoding='utf-8')
        except (SyntaxError, UnicodeDecodeError):
            continue
        match = _MARKER_LINE_RE.search(source)
        if match is None:
            continue
        # Line number for a clickable annotation.
        line_no = source.count('\n', 0, match.start()) + 1
        try:
            rel = py_file.relative_to(Path.cwd())
        except ValueError:
            rel = py_file
        errors.append(
            f'::error file={rel},line={line_no},'
            f'title=Architecture: escape-hatch marker in Core services::'
            f"the '{ESCAPE_HATCH_MARKER}' marker is reserved for module code "
            f'(app/modules/**). Core services write to Core-owned models '
            f'directly and legitimately; the marker is misleading here. '
            f'Remove it (AGENTS.md §3 Escape Hatch).'
        )
    return errors
