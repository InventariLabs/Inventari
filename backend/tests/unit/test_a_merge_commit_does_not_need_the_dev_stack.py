"""A merge commit leaves the pre-commit file checks to the gates on its merged tree.

Git falls back to the pre-commit hook for a merge commit, and a merge is often
committed where no development stack runs. Every file check goes through the
guard in ``scripts/pre-commit-stack.sh``, which stands down while ``MERGE_HEAD``
exists: the pre-push gate still judges the merged tree, and the ``commit-msg``
hook still checks the message. Without it a merge fails on
``service "…" is not running`` before any gate can tell a real failure from the
environment.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)
_GUARD = _REPO_ROOT / 'scripts' / 'pre-commit-stack.sh'
_GUARD_ENTRY = 'scripts/pre-commit-stack.sh'


def _git() -> str:
    git = shutil.which('git')
    if git is None:
        pytest.skip('git is not installed here')
    return git


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    subprocess.run([_git(), 'init', '-q'], cwd=tmp_path, check=True)
    return tmp_path


def _run(repo: Path, *command: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [str(_GUARD), *command], cwd=repo, capture_output=True, text=True
    )


def _merge_head(repo: Path) -> Path:
    out = subprocess.run(
        [_git(), 'rev-parse', '--git-path', 'MERGE_HEAD'],
        cwd=repo,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()
    return repo / out


class TestTheGuard:
    def test_runs_the_check_when_no_merge_is_in_progress(self, repo: Path) -> None:
        completed = _run(repo, 'sh', '-c', 'echo the check ran')

        assert completed.returncode == 0, completed.stderr
        assert 'the check ran' in completed.stdout

    def test_stands_down_while_a_merge_is_in_progress(self, repo: Path) -> None:
        _merge_head(repo).write_text('0' * 40 + '\n', encoding='utf-8')

        completed = _run(repo, 'sh', '-c', 'echo the check ran; exit 1')

        assert completed.returncode == 0, completed.stderr
        assert 'the check ran' not in completed.stdout

    def test_the_guard_is_executable(self) -> None:
        assert os.access(_GUARD, os.X_OK)


class TestTheHookConfiguration:
    def test_every_file_check_goes_through_the_guard(self) -> None:
        config = (_REPO_ROOT / '.pre-commit-config.yaml').read_text(encoding='utf-8')
        entries = dict(
            re.findall(
                r'^      - id: ([\w-]+)\n(?:.*\n)*?        entry: (.+)$', config, re.M
            )
        )

        assert entries
        assert entries.pop('commit-message-prose').startswith(
            'python3 backend/scripts/check_internal_ids.py --commit-msg'
        )
        for hook_id, entry in entries.items():
            assert entry.startswith(f'{_GUARD_ENTRY} '), (hook_id, entry)
