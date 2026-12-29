"""`scripts/module.sh` adds an outside module to the published images with one command.

The images carry compiled screens, so the script builds the frontend image on the
machine, and only then changes the installation: a package that is refused, a
screen that does not build or a migration that fails leaves the application as
it was.

The script runs for real here, under the system's ``sh``, on a git checkout of a
release. ``docker`` is a stand-in that records how it was called, plays the
``manage.py`` commands on the checkout's module trees and notes which screens
each build was given; what is pinned is the script's own decisions. That the
built screens open in a browser was walked on a clean machine.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)
_SH = shutil.which('sh') or '/bin/sh'
_GIT = shutil.which('git') or '/usr/bin/git'

_IMAGES = 'docker-compose.prod.yml:docker-compose.images.yml'
_OVERLAID = f'{_IMAGES}:docker-compose.modules.yml'
_ADDRESS = 'https://example.com/drive.git'

_FAKE_DOCKER = r"""#!/bin/sh
state="$FAKE_STATE"
printf '%s\n' "$*" >> "$state/calls"
case "$1" in
    info|tag|rmi) exit 0 ;;
    run) cat "$state/meminfo"; exit 0 ;;
    build)
        eval "context=\${$#}"
        screens=$(ls "$context/src/modules" | tr '\n' ' ')
        echo "$screens" >> "$state/builds"
        for name in $(cat "$state/broken-screens" 2>/dev/null); do
            case " $screens" in *" $name "*) echo "$name does not build" >&2; exit 1 ;; esac
        done
        exit 0 ;;
    compose) shift ;;
    *) echo "fake docker: unexpected: $*" >&2; exit 3 ;;
esac
while [ "$1" = -f ]; do shift 2; done
case "$1" in
    up|exec) exit 0 ;;
    run) ;;
    *) echo "fake docker: unexpected: compose $*" >&2; exit 3 ;;
esac
stage=""
while [ $# -gt 0 ] && [ "$1" != manage.py ]; do
    case "$1" in
        -v) stage=${2%:/stage}; shift ;;
        sh) exit 0 ;;
    esac
    shift
done
shift
add() {
    mkdir -p "backend/app/modules/$1" "frontend/src/modules/$1"
    echo '{}' > "backend/app/modules/$1/manifest.json"
    echo screens > "frontend/src/modules/$1/module.ts"
}
case "$1 $2" in
    "module stage")
        [ ! -e "$state/refused" ] || { echo 'Refusing to install an unsigned package.'; exit 1; }
        name=$(basename "$3" .git)
        printf '%s' "$name" > "$stage/name"
        printf 'abc123' > "$stage/commit"
        mkdir -p "$stage/screens/$name"
        echo screens > "$stage/screens/$name/module.ts" ;;
    "module install") add "$(basename "$3" .git)" ;;
    "module upgrade") [ ! -e "$state/upgrade-fails" ] ;;
    "module uninstall")
        case " $* " in
            *" --check "*) [ ! -e "$state/has-dependents" ] ;;
            *) [ -e "$state/declined" ] \
                   || rm -rf "backend/app/modules/$3" "frontend/src/modules/$3" ;;
        esac ;;
    "module list") cat "$state/rejected" 2>/dev/null || true ;;
    "db upgrade-modules") [ ! -e "$state/migration-fails" ] ;;
    *) echo "fake docker: unexpected: manage.py $*" >&2; exit 3 ;;
esac
"""


@pytest.fixture
def installation(tmp_path: Path) -> Path:
    """A checkout of a release with one module of its own, on the images."""
    root = tmp_path / 'inventari'
    for name in (
        'scripts/module.sh',
        'docker-compose.prod.yml',
        'docker-compose.images.yml',
        'docker-compose.modules.yml',
    ):
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(_REPO_ROOT / name, root / name)
    for name, body in (
        ('backend/pyproject.toml', 'version = "9.0.0"\n'),
        ('backend/app/modules/warehouse/manifest.json', '{}\n'),
        ('frontend/src/modules/warehouse/module.ts', 'screens\n'),
    ):
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_text(body, encoding='utf-8')
    env = {
        **os.environ,
        'GIT_AUTHOR_NAME': 'test',
        'GIT_AUTHOR_EMAIL': 'test@example.com',
        'GIT_COMMITTER_NAME': 'test',
        'GIT_COMMITTER_EMAIL': 'test@example.com',
        'GIT_CONFIG_GLOBAL': '/dev/null',
    }
    for command in (
        [_GIT, 'init', '-q', '-b', 'main'],
        [_GIT, 'add', '-A'],
        [_GIT, 'commit', '-q', '-m', 'release'],
    ):
        subprocess.run(command, cwd=root, env=env, check=True)
    _write_env(root, _IMAGES)

    state = tmp_path / 'state'
    state.mkdir()
    (state / 'calls').write_text('', encoding='utf-8')
    (state / 'builds').write_text('', encoding='utf-8')
    (state / 'meminfo').write_text('MemAvailable:    3000000 kB\n', encoding='utf-8')
    shims = tmp_path / 'bin'
    shims.mkdir()
    (shims / 'docker').write_text(_FAKE_DOCKER, encoding='utf-8')
    (shims / 'docker').chmod(0o755)
    return root


def _write_env(root: Path, compose_file: str) -> None:
    (root / '.env').write_text(
        f'INVENTARI_VERSION=9.0.0\nCOMPOSE_FILE={compose_file}\n', encoding='utf-8'
    )


def _module(root: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [_SH, str(root / 'scripts/module.sh'), *args],
        env={
            **os.environ,
            'PATH': f'{root.parent / "bin"}:{os.environ["PATH"]}',
            'FAKE_STATE': str(root.parent / 'state'),
            'GIT_CONFIG_GLOBAL': '/dev/null',
        },
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _set(root: Path, name: str, content: str = '') -> None:
    (root.parent / 'state' / name).write_text(content, encoding='utf-8')


def _lines(root: Path, name: str) -> list[str]:
    return (root.parent / 'state' / name).read_text(encoding='utf-8').splitlines()


def _compose_file(root: Path) -> str:
    env = (root / '.env').read_text(encoding='utf-8')
    return env.split('COMPOSE_FILE=')[1].strip()


def _screens_built(root: Path) -> list[list[str]]:
    return [line.split() for line in _lines(root, 'builds')]


def _managed(root: Path) -> list[str]:
    return [
        call.split('manage.py ')[1]
        for call in _lines(root, 'calls')
        if 'manage.py ' in call
    ]


def _restarted(root: Path) -> list[str]:
    return [call for call in _lines(root, 'calls') if ' up -d ' in call]


def _install(root: Path, address: str = _ADDRESS) -> subprocess.CompletedProcess[str]:
    return _module(root, 'install', address, '--rev', 'v1.0.0')


class TestInstall:
    def test_the_screens_are_built_with_the_module_before_it_is_installed(
        self, installation: Path
    ) -> None:
        result = _install(installation)

        assert result.returncode == 0, result.stderr
        assert _screens_built(installation) == [['drive', 'warehouse']]
        calls = _lines(installation, 'calls')
        build = next(i for i, c in enumerate(calls) if c.startswith('build '))
        stage = next(i for i, c in enumerate(calls) if 'module stage' in c)
        add = next(i for i, c in enumerate(calls) if 'module install' in c)
        assert stage < build < add
        assert '--expect-commit abc123' in calls[add]
        assert _compose_file(installation) == _OVERLAID
        assert len(_restarted(installation)) == 1
        assert '--pull never' in _restarted(installation)[0]

    def test_the_migrations_run_before_the_application_restarts(
        self, installation: Path
    ) -> None:
        _install(installation)
        calls = _lines(installation, 'calls')

        migrate = next(i for i, c in enumerate(calls) if 'upgrade-modules' in c)
        assert migrate < calls.index(_restarted(installation)[0])

    @pytest.mark.parametrize(
        'state, content',
        [
            ('refused', ''),
            ('broken-screens', 'drive'),
            ('meminfo', 'MemAvailable:     500000 kB\n'),
        ],
        ids=['the package is refused', 'the screens do not build', 'memory is short'],
    )
    def test_a_stopped_install_changes_nothing(
        self, installation: Path, state: str, content: str
    ) -> None:
        _set(installation, state, content)

        result = _install(installation)

        assert result.returncode == 1
        assert 'Nothing was changed' in result.stderr
        assert not [c for c in _managed(installation) if 'module install' in c]
        assert _compose_file(installation) == _IMAGES
        assert _restarted(installation) == []

    def test_a_failed_migration_removes_the_module_again(
        self, installation: Path
    ) -> None:
        _set(installation, 'migration-fails')

        result = _install(installation)

        assert result.returncode == 1
        assert _managed(installation)[-1] == 'module uninstall drive --force'
        assert _compose_file(installation) == _IMAGES
        assert _restarted(installation) == []

    def test_a_version_must_be_named(self, installation: Path) -> None:
        result = _module(installation, 'install', _ADDRESS)

        assert result.returncode == 1
        assert '--rev' in result.stderr
        assert _lines(installation, 'calls') == []

    def test_a_build_from_source_is_sent_to_manage_py(self, installation: Path) -> None:
        _write_env(installation, 'docker-compose.prod.yml')

        result = _install(installation)

        assert result.returncode == 1
        assert 'manage.py module' in result.stderr


class TestUpgrade:
    def test_a_refused_upgrade_restarts_nothing(self, installation: Path) -> None:
        _install(installation)
        _set(installation, 'upgrade-fails')
        restarts = len(_restarted(installation))

        result = _module(installation, 'upgrade', _ADDRESS, '--rev', 'v2.0.0')

        assert result.returncode == 1
        assert len(_restarted(installation)) == restarts

    def test_it_is_checked_as_an_upgrade_and_builds_the_new_screens(
        self, installation: Path
    ) -> None:
        _install(installation)

        result = _module(
            installation, 'upgrade', _ADDRESS, '--rev', 'v2.0.0', '--allow-unsigned'
        )

        assert result.returncode == 0, result.stderr
        stage, upgrade = _managed(installation)[-2:]
        assert stage.startswith('module stage')
        assert '--upgrade --allow-unsigned' in stage
        assert upgrade.startswith('module upgrade')
        assert _screens_built(installation)[-1] == ['drive', 'warehouse']


class TestUninstall:
    def test_the_last_module_goes_back_to_the_published_images(
        self, installation: Path
    ) -> None:
        _install(installation)

        result = _module(installation, 'uninstall', 'drive')

        assert result.returncode == 0, result.stderr
        assert len(_screens_built(installation)) == 1
        assert _compose_file(installation) == _IMAGES
        assert '--pull missing' in _restarted(installation)[-1]

    def test_the_other_modules_keep_their_screens(self, installation: Path) -> None:
        _install(installation)
        _install(installation, 'https://example.com/loans.git')

        result = _module(installation, 'uninstall', 'drive')

        assert result.returncode == 0, result.stderr
        assert _screens_built(installation)[-1] == ['loans', 'warehouse']
        assert _compose_file(installation) == _OVERLAID

    @pytest.mark.parametrize('state', ['has-dependents', 'declined'])
    def test_a_module_that_stays_restarts_nothing(
        self, installation: Path, state: str
    ) -> None:
        _install(installation)
        _set(installation, state)
        restarts = len(_restarted(installation))

        _module(installation, 'uninstall', 'drive')

        assert (installation / 'frontend/src/modules/drive').is_dir()
        assert _compose_file(installation) == _OVERLAID
        assert len(_restarted(installation)) == restarts


class TestRebuildAfterAnUpdate:
    def test_a_module_whose_screens_fail_is_left_out_and_named(
        self, installation: Path
    ) -> None:
        _install(installation)
        _install(installation, 'https://example.com/loans.git')
        _set(installation, 'broken-screens', 'drive')

        result = _module(installation, 'rebuild')

        assert result.returncode == 0, result.stderr
        assert _screens_built(installation)[-1] == ['loans', 'warehouse']
        assert 'left out:\n    drive\n' in result.stdout
        assert (installation / 'frontend/src/modules/drive').is_dir()

        # A later change to another module does not stumble over it.
        other = _install(installation, 'https://example.com/rota.git')
        assert other.returncode == 0, other.stderr
        assert _screens_built(installation)[-1] == ['loans', 'rota', 'warehouse']

    def test_a_module_the_release_rejects_is_named(self, installation: Path) -> None:
        _install(installation)
        _set(installation, 'rejected', '  - drive: module import failed\n')

        result = _module(installation, 'rebuild')

        assert result.returncode == 0, result.stderr
        assert 'drive: module import failed' in result.stdout

    def test_a_release_that_does_not_build_stops(self, installation: Path) -> None:
        _install(installation)
        _set(installation, 'broken-screens', 'warehouse')

        result = _module(installation, 'rebuild')

        assert result.returncode == 1

    def test_without_outside_modules_there_is_nothing_to_build(
        self, installation: Path
    ) -> None:
        result = _module(installation, 'rebuild')

        assert result.returncode == 0, result.stderr
        assert _screens_built(installation) == []


def test_the_modules_file_mounts_both_trees_and_names_the_local_image() -> None:
    services = yaml.safe_load(
        (_REPO_ROOT / 'docker-compose.modules.yml').read_text(encoding='utf-8')
    )['services']

    assert [v.split(':')[1] for v in services['backend']['volumes']] == [
        '/app/app/modules',
        '/frontend-modules',
    ]
    assert services['frontend']['image'].startswith('inventari-frontend-modules:')
    assert services['frontend']['pull_policy'] == 'never'
