"""`check-layout` reports a failed QA fixture instead of hiding its message.

The screen layout check first provisions the QA organization with
``manage.py qa fixture --variant one``. The fixture prints its own refusal on
stdout and exits nonzero; redirecting that stream to ``/dev/null`` leaves the
make failure with no message beside it. The recipe captures the output and
prints it when the command fails, while a successful run stays quiet.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)

_FIXTURE_FAILED = '✘ one: the QA fixture refusal'
_FIXTURE_SUCCEEDED = '✔ QA One — seeded'


def _recipe(makefile: str, target: str) -> list[str]:
    """The recipe lines of one Makefile target, up to the next target."""
    lines = makefile.splitlines()
    start = next(i for i, line in enumerate(lines) if line.startswith(f'{target}:'))
    body: list[str] = []
    for line in lines[start + 1 :]:
        if line and not line.startswith(('\t', ' ', '#')):
            break
        body.append(line)
    while body and not body[-1].strip():
        body.pop()
    return body


def _commands(recipe: list[str]) -> list[str]:
    """The recipe as make runs it: one shell invocation per continued line."""
    lines: list[str] = []
    for raw in recipe:
        line = raw.replace('$(DOCKER_COMPOSE)', 'docker compose')
        for color in ('BLUE', 'GREEN', 'YELLOW', 'RED', 'NC'):
            line = line.replace(f'$({color})', '')
        line = line.replace('$$', '$')
        if line.startswith('\t'):
            line = line[1:]
        if line.startswith('@'):
            line = line[1:]
        lines.append(line)
    commands: list[str] = []
    pending: list[str] = []
    for line in lines:
        pending.append(line)
        if not line.rstrip().endswith('\\'):
            commands.append('\n'.join(pending))
            pending = []
    if pending:
        commands.append('\n'.join(pending))
    return commands


def _stubs(tmp_path: Path) -> Path:
    """A `docker` that answers the two calls of the recipe, and a `node`."""
    bin_dir = tmp_path / 'bin'
    bin_dir.mkdir()
    docker = bin_dir / 'docker'
    docker.write_text(
        '#!/bin/sh\n'
        'if [ "$1" = "compose" ]; then shift; fi\n'
        'case "$1" in\n'
        '  exec)\n'
        '    printf "%s\\n" "${FAKE_FIXTURE_OUTPUT:-}"\n'
        '    exit "${FAKE_FIXTURE_STATUS:-0}"\n'
        '    ;;\n'
        '  port)\n'
        '    echo "127.0.0.1:8000"\n'
        '    ;;\n'
        '  *)\n'
        '    echo "unexpected docker call: $*" >&2\n'
        '    exit 1\n'
        '    ;;\n'
        'esac\n',
        encoding='utf-8',
    )
    docker.chmod(0o755)
    node = bin_dir / 'node'
    node.write_text('#!/bin/sh\necho "layout check ran: $*"\n', encoding='utf-8')
    node.chmod(0o755)
    return bin_dir


def _run(
    tmp_path: Path, *, status: int, output: str
) -> subprocess.CompletedProcess[str]:
    makefile = (_REPO_ROOT / 'Makefile').read_text(encoding='utf-8')
    commands = _commands(_recipe(makefile, 'check-layout'))
    bin_dir = _stubs(tmp_path)
    env = {
        **os.environ,
        'PATH': f'{bin_dir}{os.pathsep}{os.environ.get("PATH", "")}',
        'FAKE_FIXTURE_STATUS': str(status),
        'FAKE_FIXTURE_OUTPUT': output,
    }
    stdout: list[str] = []
    stderr: list[str] = []
    returncode = 0
    for command in commands:
        completed = subprocess.run(
            ['/bin/sh', '-c', command],
            cwd=_REPO_ROOT,
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        stdout.append(completed.stdout)
        stderr.append(completed.stderr)
        returncode = completed.returncode
        if returncode:
            break
    return subprocess.CompletedProcess(
        commands, returncode, ''.join(stdout), ''.join(stderr)
    )


def test_a_failed_fixture_prints_its_message_and_stops_the_check(
    tmp_path: Path,
) -> None:
    completed = _run(tmp_path, status=1, output=_FIXTURE_FAILED)

    assert completed.returncode == 1
    assert _FIXTURE_FAILED in completed.stdout
    assert 'layout check ran' not in completed.stdout


def test_a_successful_fixture_keeps_the_check_quiet_and_runs_it(
    tmp_path: Path,
) -> None:
    completed = _run(tmp_path, status=0, output=_FIXTURE_SUCCEEDED)

    assert completed.returncode == 0
    assert _FIXTURE_SUCCEEDED not in completed.stdout
    assert 'layout check ran' in completed.stdout
