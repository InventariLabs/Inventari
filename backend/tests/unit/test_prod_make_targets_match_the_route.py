"""The production `make` targets run the stack of the route the install runs.

A `.env` that names COMPOSE_FILE already says which files make the stack, so
`-f docker-compose.prod.yml`, which would override it with the build file
alone, belongs only to an installation without the line. Whether `make deploy`
pulls or builds is a second question: it pulls when the list names
docker-compose.images.yml, and builds any other list (Tailscale beside the
build file, say) on the server. The test container has no `make`, so the
Makefile is read as text and the shell commands its two route variables run are
run here, against an `.env` of each kind.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)

_MAKEFILE = (_REPO_ROOT / 'Makefile').read_text(encoding='utf-8')


def _recipe(target: str) -> str:
    match = re.search(
        rf'^{target}:.*\n((?:[\t].*\n|ifeq.*\n|else.*\n|endif.*\n)+)', _MAKEFILE, re.M
    )
    assert match, f'no recipe for {target}'
    return match.group(1)


def _route(variable: str, env_dir: Path) -> str:
    """What `$(shell …)` gives the variable in a checkout holding that `.env`."""
    match = re.search(rf'^{variable} := \$\(shell (.+)\)$', _MAKEFILE, re.M)
    assert match, f'{variable} is not one $(shell …) line'
    sh = shutil.which('sh')
    if sh is None:
        pytest.skip('no sh')
    command = match.group(1)
    assert '$' not in command, 'make would expand this before the shell sees it'
    result = subprocess.run(
        [sh, '-c', command], cwd=env_dir, capture_output=True, text=True, check=False
    )
    return result.stdout.strip()


_TAILSCALE = 'docker-compose.prod.yml:docker-compose.tailscale.yml'
_IMAGES = 'docker-compose.prod.yml:docker-compose.images.yml'


@pytest.mark.parametrize(
    ('env_file', 'names_files', 'on_images'),
    [
        (None, '', ''),
        ('DOMAIN=example.com\n', '', ''),
        (f'# COMPOSE_FILE={_IMAGES}\n', '', ''),
        (f'COMPOSE_FILE={_IMAGES}\n', 'yes', 'yes'),
        (f'COMPOSE_FILE={_IMAGES}:docker-compose.tailscale.yml\n', 'yes', 'yes'),
        (f'COMPOSE_FILE={_TAILSCALE}\n', 'yes', ''),
        # Compose takes the last line, as an appended `echo … >> .env` leaves it.
        (f'COMPOSE_FILE={_TAILSCALE}\nCOMPOSE_FILE={_IMAGES}\n', 'yes', 'yes'),
        (f'COMPOSE_FILE={_IMAGES}\nCOMPOSE_FILE={_TAILSCALE}\n', 'yes', ''),
    ],
)
def test_the_route_is_read_from_the_env_file(
    tmp_path: Path, env_file: str | None, names_files: str, on_images: str
) -> None:
    if env_file is not None:
        (tmp_path / '.env').write_text(env_file, encoding='utf-8')

    assert _route('PROD_ON_IMAGES', tmp_path) == on_images
    assert _route('PROD_NAMES_FILES', tmp_path) == names_files


def test_the_file_flag_belongs_to_an_env_that_names_no_files() -> None:
    assert re.search(
        r'^PROD_COMPOSE := docker compose \$\(if \$\(PROD_NAMES_FILES\),,-f docker-compose\.prod\.yml\)$',
        _MAKEFILE,
        re.M,
    )


def test_the_prod_targets_name_no_compose_file_themselves() -> None:
    for target in ('deploy', 'backup-verify', 'backup-status'):
        recipe = _recipe(target)
        assert 'docker-compose.prod.yml' not in recipe, target
        assert 'docker compose' not in recipe, target
        assert '$(PROD_COMPOSE)' in recipe, target


def test_deploy_pulls_on_the_images_and_builds_otherwise() -> None:
    recipe = _recipe('deploy')

    assert re.search(
        r'ifeq \(\$\(PROD_ON_IMAGES\),yes\)\n\t@\$\(PROD_COMPOSE\) pull\n'
        # The pulled release has none of the outside modules' screens.
        r'\t@sh scripts/module\.sh rebuild\n'
        r'else\n\t@\$\(PROD_COMPOSE\) build --parallel\nendif\n',
        recipe,
    )
    assert '$(PROD_COMPOSE) up -d --force-recreate --no-build' in recipe
