"""Exported backup keys and the local deploy target stay out of git."""

import os
import shutil
import subprocess
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit
REPO = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)
GIT = shutil.which('git') or '/usr/bin/git'


def test_backup_key_exports_are_ignored_without_hiding_generator_scripts(tmp_path):
    """Key exports stay private while existing and future generators stay visible."""
    shutil.copyfile(REPO / '.gitignore', tmp_path / '.gitignore')
    subprocess.run([GIT, 'init', '-q', str(tmp_path)], check=True)
    paths = [
        'backup-key.txt',
        'exports/backup-key-recovery.txt',
        'scripts/backup-key.sh',
        'scripts/backup-key-new.sh',
    ]
    result = subprocess.run(
        [GIT, 'check-ignore', '--no-index', *paths],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        check=True,
    )
    assert result.stdout.splitlines() == paths[:2]


def test_the_local_deploy_target_is_ignored(tmp_path):
    """The file names a user, a host and a path of one machine."""
    shutil.copyfile(REPO / '.gitignore', tmp_path / '.gitignore')
    subprocess.run([GIT, 'init', '-q', str(tmp_path)], check=True)
    result = subprocess.run(
        [GIT, 'check-ignore', '--no-index', '.deploy.env'], cwd=tmp_path, check=False
    )
    assert result.returncode == 0
