"""The dev frontend installs from the lockfile, never through it.

The startup command of ``frontend/Dockerfile.dev`` runs against the bind
mount — the host's own ``frontend`` tree — so an ``npm install`` there that
finds a gap between ``package.json`` and ``package-lock.json`` writes the
missing lines into a **tracked** file. One such drift was fixed by
regenerating the lock; the command that caused it was still in place, ready
to cause the next one, which is why the symptom came back as a theory
(2026-08-29).

``npm ci`` cannot write the lock. On a drift it refuses with an error that
names the two files, the container stops instead of starting, and `git
status` after ``make dev-up`` stays clean — a signal rather than a dirty
tree.
"""

from __future__ import annotations

import fcntl
import json
import os
import subprocess
import time
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)
_DOCKERFILE = _REPO_ROOT / 'frontend' / 'Dockerfile.dev'


def _lines() -> list[str]:
    return _DOCKERFILE.read_text().splitlines()


def test_the_startup_command_installs_with_npm_ci() -> None:
    cmd = next(line for line in _lines() if line.startswith('CMD '))
    assert 'npm ci' in cmd, (
        f'the container starts with an install that can rewrite the lock: {cmd}'
    )
    assert 'npm install' not in cmd


def test_the_build_layer_installs_with_npm_ci() -> None:
    runs = [line for line in _lines() if line.startswith('RUN ')]
    assert runs, 'the Dockerfile installs nothing at build time'
    offenders = [line for line in runs if 'npm install' in line]
    assert not offenders, f'a build step still installs through the lock: {offenders}'


def test_a_drift_is_named_where_it_is_refused() -> None:
    """The refusal has to say what to do, or the reader gets an npm usage dump.

    A container that dies on startup is only a signal if the line it dies on
    names the file that has to be regenerated — on the host, where the lock
    lives.
    """
    cmd = next(line for line in _lines() if line.startswith('CMD '))
    assert 'package-lock.json' in cmd
    assert 'out of sync' in cmd


def test_a_changed_manifest_reaches_the_installer() -> None:
    """A stale lock arrives as a moved package.json, and only as that.

    The install runs when `node_modules` is missing or a manifest is newer
    than it. Testing only the lock misses the whole case this exists for:
    package.json gains a dependency, the lock does not follow, and node_modules
    is younger than both — the install would be skipped, the drift would sail
    through, and the container would start on a tree that is missing a
    package. Both manifests have to be able to trigger it.
    """
    cmd = next(line for line in _lines() if line.startswith('CMD '))
    assert 'package.json -nt node_modules' in cmd
    assert 'package-lock.json -nt node_modules' in cmd


def _startup_script() -> str:
    cmd = next(line for line in _lines() if line.startswith('CMD '))
    argv: list[str] = json.loads(cmd[len('CMD ') :])
    assert argv[:2] == ['sh', '-c'], f'the startup command is not a shell: {argv}'
    return argv[2]


# A moment well before any install the test starts, so both manifests look
# stale to the startup freshness check without reading the moving clock.
_MANIFEST_MTIME = 1_000_000_000


def _frontend_tree(tmp_path: Path) -> Path:
    """A checkout whose manifests predate anything an install writes."""
    frontend = tmp_path / 'frontend'
    frontend.mkdir()
    (frontend / 'package.json').write_text('{}', encoding='utf-8')
    (frontend / 'package-lock.json').write_text('{}', encoding='utf-8')
    os.utime(frontend / 'package.json', (_MANIFEST_MTIME, _MANIFEST_MTIME))
    os.utime(frontend / 'package-lock.json', (_MANIFEST_MTIME, _MANIFEST_MTIME))
    return frontend


def _install_fake_npm(frontend: Path, script: str) -> None:
    npm = frontend / 'npm'
    npm.write_text(script, encoding='utf-8')
    npm.chmod(0o755)


def _startup_env(frontend: Path, log: Path | None = None) -> dict[str, str]:
    env = dict(os.environ)
    env['PATH'] = f'{frontend}:{env["PATH"]}'
    if log is not None:
        env['NPM_LOG'] = str(log)
    return env


# An install takes a second, and a second install refuses to run beside it the
# way npm does: both reify the same node_modules and one meets ENOTEMPTY.
_SERIALISING_NPM = """\
#!/bin/sh
echo "$1" >> "$NPM_LOG"
case "$1" in
  ci)
    if [ -e install-in-progress ]; then
      echo "npm error ENOTEMPTY: directory not empty, rmdir node_modules/recharts/es6" >&2
      exit 1
    fi
    : > install-in-progress
    rm -rf node_modules
    sleep 1
    mkdir -p node_modules/.bin
    touch node_modules
    rm install-in-progress
    ;;
  run)
    sleep 2
    ;;
esac
"""


def test_two_stacks_share_one_startup_install(tmp_path: Path) -> None:
    """Both dev stacks bind one checkout, so one install serves both starts.

    The primary and the isolated stack mount the same ``frontend`` directory.
    Overlapping ``npm ci`` runs delete each other's ``node_modules`` and npm
    exits with ENOTEMPTY, which the startup command then reports as lock
    drift that npm never described.
    """
    frontend = _frontend_tree(tmp_path)
    log = tmp_path / 'npm.log'
    _install_fake_npm(frontend, _SERIALISING_NPM)
    env = _startup_env(frontend, log)
    script = _startup_script()

    first = subprocess.Popen(['/bin/sh', '-c', script], cwd=frontend, env=env)
    second: subprocess.Popen[bytes] | None = None
    try:
        marker = frontend / 'install-in-progress'
        deadline = time.monotonic() + 10
        while not marker.exists() and time.monotonic() < deadline:
            time.sleep(0.01)
        assert marker.exists(), 'the first start never reached the install'

        second = subprocess.Popen(['/bin/sh', '-c', script], cwd=frontend, env=env)
        deadline = time.monotonic() + 10
        while log.read_text(encoding='utf-8').split() != ['ci', 'run', 'run']:
            if time.monotonic() > deadline:
                break
            time.sleep(0.01)
        assert log.read_text(encoding='utf-8').split() == ['ci', 'run', 'run'], (
            'the second start installed over the first'
        )
        with (frontend / 'package.json').open('rb') as manifest:
            fcntl.flock(manifest, fcntl.LOCK_EX | fcntl.LOCK_NB)

        assert second.wait(timeout=30) == 0, 'the second start failed its install'
        assert first.wait(timeout=30) == 0
    finally:
        for process in (first, second):
            if process is not None and process.poll() is None:
                process.kill()
                process.wait()


_DRIFT_OUTPUT = (
    'npm error `npm ci` can only install packages when your package.json and '
    'package-lock.json or npm-shrinkwrap.json are in sync. Please update your '
    'lock file with `npm install` before continuing.'
)


@pytest.mark.parametrize(
    ('output', 'message'),
    [
        (_DRIFT_OUTPUT, 'out of sync'),
        (
            "npm error ENOTEMPTY: directory not empty, rmdir 'node_modules/recharts/es6'",
            'npm ci failed',
        ),
    ],
)
def test_only_an_out_of_sync_lock_gets_the_regeneration_hint(
    tmp_path: Path, output: str, message: str
) -> None:
    """The hint names the lock only when npm's own refusal names it.

    A failed install has many causes; a container that calls every one of them
    a lock drift sends the reader to regenerate a file that is correct.
    """
    frontend = _frontend_tree(tmp_path)
    (frontend / 'npm-error.txt').write_text(output, encoding='utf-8')
    _install_fake_npm(frontend, '#!/bin/sh\ncat npm-error.txt >&2\nexit 1\n')

    result = subprocess.run(
        ['/bin/sh', '-c', _startup_script()],
        cwd=frontend,
        env=_startup_env(frontend),
        capture_output=True,
        text=True,
        timeout=30,
    )

    assert result.returncode == 1
    assert message in result.stderr
    if message != 'out of sync':
        assert 'out of sync' not in result.stderr
