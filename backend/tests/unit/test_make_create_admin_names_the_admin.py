"""`make create-admin` without `name=` leaves the name to the command.

The command's own default names the account "Administrator". A recipe that
always passes `--name "$(name)"` hands it an empty string instead whenever the
caller leaves `name=` out, and the first admin of an installation is created
without a name. The test reads the Makefile as text: the test container has
no `make`.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)

_MAKEFILE = (_REPO_ROOT / 'Makefile').read_text(encoding='utf-8')


def _target() -> re.Match[str]:
    match = re.search(r'^create-admin:(.*)\n((?:\t.*\n)+)', _MAKEFILE, re.M)
    assert match, 'no create-admin target'
    return match


def test_the_name_is_passed_only_when_given() -> None:
    recipe = _target().group(2)
    assert '--name' in recipe
    assert re.search(r'\$\(if \$\(name\),--name "\$\(name\)"\)', recipe), recipe


def test_the_usage_line_names_every_option() -> None:
    usage = _target().group(1)
    for option in ('email=', 'password=', 'name=', 'ALLOW_WEAK_PASSWORD='):
        assert option in usage, f'the usage line of create-admin omits {option}'
