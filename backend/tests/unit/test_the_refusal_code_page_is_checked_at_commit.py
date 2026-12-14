"""The refusal-code page is checked at commit time and says how to refresh it.

A refusal key added without regenerating ``docs/api/ERRORS.md`` leaves the
page stale, and the drift test catches it only in the full suite. The
pre-commit hook runs the generator's check whenever a backend Python file, a
module's English catalogue or the page changes, and a failed check prints the
command that regenerates the page, so the branch is refreshed before it
reaches the queue.
"""

from __future__ import annotations

import importlib.util
import os
import re
import sys
from pathlib import Path

import pytest
import yaml

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)
_CONFIG = _REPO_ROOT / '.pre-commit-config.yaml'
_SCRIPT = _REPO_ROOT / 'backend' / 'scripts' / 'generate_error_codes.py'
_PAGE = _REPO_ROOT / 'docs' / 'api' / 'ERRORS.md'
_HOOK_ENTRY = (
    'scripts/pre-commit-stack.sh docker compose exec -T backend '
    'uv run python scripts/generate_error_codes.py --check'
)
_REGENERATE = (
    'docker compose exec -T backend uv run python '
    'scripts/generate_error_codes.py > /tmp/ERRORS.md '
    '&& mv /tmp/ERRORS.md docs/api/ERRORS.md'
)


def _hook() -> dict:
    config = yaml.safe_load(_CONFIG.read_text(encoding='utf-8'))
    return next(
        hook
        for repo in config['repos']
        for hook in repo['hooks']
        if hook['id'] == 'error-codes-page'
    )


def test_the_commit_hook_checks_the_refusal_code_page() -> None:
    hook = _hook()

    assert hook['entry'] == _HOOK_ENTRY
    assert hook['language'] == 'system'
    assert hook['pass_filenames'] is False


def test_the_commit_hook_fires_on_every_input_of_the_page() -> None:
    pattern = _hook()['files']

    for path in (
        'backend/app/i18n/_errors_pl.py',
        'backend/app/modules/warehouse/i18n/en.json',
        'docs/api/ERRORS.md',
    ):
        assert re.search(pattern, path), f'{pattern!r} does not fire on {path}'

    for path in ('frontend/src/App.tsx', 'README.md'):
        assert not re.search(pattern, path), f'{pattern!r} fires on {path}'


def test_a_stale_page_failure_names_the_regeneration_command(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    spec = importlib.util.spec_from_file_location('generate_error_codes', _SCRIPT)
    assert spec is not None and spec.loader is not None
    generator = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(generator)

    page = tmp_path / 'ERRORS.md'
    page.write_text(
        'intro\n' + generator.BEGIN + '\n| stale |\n' + generator.END + '\n',
        encoding='utf-8',
    )
    monkeypatch.setattr(generator, 'DEFAULT_OUTPUT', page)
    monkeypatch.setattr(generator, 'build_block', lambda: 'fresh block')
    monkeypatch.setattr(sys, 'argv', ['generate_error_codes.py', '--check'])

    assert generator.main() == 1
    output = capsys.readouterr().out
    assert 'CHECK FAILED' in output
    assert _REGENERATE in output


def test_the_readers_are_sent_to_the_regeneration_command() -> None:
    instructions = (_REPO_ROOT / 'AGENTS.md').read_text(encoding='utf-8')
    page = _PAGE.read_text(encoding='utf-8')

    assert 'the refusal-code page' in instructions
    assert _REGENERATE in page
