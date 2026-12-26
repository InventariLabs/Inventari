"""The dead-code whitelist's reserved section, held to a date.

Most whitelist entries name a caller the scanner cannot see, which a grep can
check. The reserved section silences names with no caller yet (module extension
surface), so each needs a trailing ``owner=<who> expires=<YYYY-MM-DD> <reason>``.
A passed date warns; it refuses no commit.
"""

from __future__ import annotations

import re
from datetime import date
from pathlib import Path

from ._baselines import _expired

#: Lines in the whitelist that bound the section.
_BEGIN = '# --- begin reserved surface'
_END = '# --- end reserved surface'

_MARKER = re.compile(
    r'#\s*owner=(?P<owner>\S+)\s+expires=(?P<expires>\S+)\s+(?P<reason>.+)$'
)


def _check_reserved_surface(
    whitelist_file: Path, today: date | None = None
) -> list[str]:
    """Every name in the reserved section names a who and a when."""
    if not whitelist_file.exists():
        return []

    today = today or date.today()
    rel = f'backend/scripts/{whitelist_file.name}'
    errors: list[str] = []
    inside = False

    for lineno, raw in enumerate(
        whitelist_file.read_text(encoding='utf-8').splitlines(), start=1
    ):
        line = raw.strip()
        if line.startswith(_BEGIN):
            inside = True
            continue
        if line.startswith(_END):
            inside = False
            continue
        if not inside or not line or line.startswith('#'):
            continue

        name = line.split('#')[0].strip()
        marker = _MARKER.search(line)
        if marker is None:
            errors.append(
                f'::error file={rel},line={lineno},title=Architecture: reserved surface without an owner::'
                f"'{name}' is silenced with no caller to point at. Add "
                f'"# owner=<who> expires=<YYYY-MM-DD> <reason>" — a name kept '
                f'on purpose needs somebody who will say when the purpose ended.'
            )
            continue
        try:
            deadline = date.fromisoformat(marker.group('expires'))
        except ValueError:
            errors.append(
                f'::error file={rel},line={lineno},title=Architecture: reserved surface with unreadable expiry::'
                f"'{name}' has expires='{marker.group('expires')}'; expected YYYY-MM-DD."
            )
            continue
        if deadline < today:
            # Recheck whether anything needs it; deleting the name lets the
            # dead-code scan speak.
            errors.append(
                _expired(
                    rel,
                    lineno,
                    'reserved surface name',
                    name,
                    deadline,
                    marker.group('owner'),
                )
            )
    return errors
