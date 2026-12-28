"""What `manage.py module` does for ``scripts/module.sh`` on the published images.

The screens there are compiled into the frontend image, so a module change is
made in two steps: the package passes every check and hands its screens over to
be built, and only then is anything installed. A command run without the script
would leave the screens as they were, so it is refused.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest
from typer.testing import CliRunner

from app.cli import _module_meta, _module_upgrade, module_packaging
from app.cli.commands_module import module_app
from app.core.module_registry import RejectedModule, module_registry

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)


@pytest.fixture
def trees(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Empty module trees and an empty tracking file."""
    for module in (module_packaging, _module_upgrade):
        monkeypatch.setattr(module, 'BACKEND_MODULES_DIR', tmp_path / 'backend')
        monkeypatch.setattr(module, 'FRONTEND_MODULES_DIR', tmp_path / 'frontend')
    (tmp_path / 'backend').mkdir()
    (tmp_path / 'frontend').mkdir()
    monkeypatch.setattr(_module_meta, 'TRACKING_FILE', tmp_path / 'tracking.json')
    monkeypatch.setattr(_module_meta, 'LEGACY_TRACKING_FILE', tmp_path / 'legacy.json')
    return tmp_path


def _package(
    root: Path, version: str = '0.1.0', *, backend: str = '', frontend: bool = True
) -> Path:
    package = root / f'package-{version}'
    (package / 'backend').mkdir(parents=True)
    (package / 'backend/__init__.py').write_text(backend, encoding='utf-8')
    (package / 'backend/manifest.json').write_text(
        json.dumps(
            {
                'name': 'donation_drive',
                'version': version,
                'display_name': 'Donation drive',
                'description': 'Collections of donated goods.',
                'module_type': 'community',
                'capabilities': [],
            }
        ),
        encoding='utf-8',
    )
    if frontend:
        (package / 'frontend').mkdir()
        (package / 'frontend/module.ts').write_text(version, encoding='utf-8')
    (package / 'module.yaml').write_text(
        'name: donation_drive\n'
        f'version: "{version}"\n'
        'components:\n'
        '  backend: true\n'
        f'  frontend: {"true" if frontend else "false"}\n'
        'requires: []\n'
        'inventari_min_version: "0.0.0"\n',
        encoding='utf-8',
    )
    return package


def _files(*roots: Path) -> list[str]:
    return sorted(
        f'{root.name}/{path.relative_to(root).as_posix()}'
        for root in roots
        for path in root.rglob('*')
        if path.is_file() and '__pycache__' not in path.parts
    )


class TestOutsideTheScript:
    @pytest.fixture(autouse=True)
    def published(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setenv('INVENTARI_PUBLISHED_IMAGES', 'true')
        monkeypatch.delenv('INVENTARI_MODULE_SCRIPT', raising=False)

    @pytest.mark.parametrize(
        'run, command',
        [
            (lambda: module_packaging.install_module('x.git', 'v1'), 'install'),
            (lambda: _module_upgrade.upgrade_module('x.git', 'v2'), 'upgrade'),
            (lambda: module_packaging.uninstall_module('donation_drive'), 'uninstall'),
        ],
    )
    def test_a_change_is_refused_and_names_the_script(
        self,
        run,
        command: str,
        monkeypatch: pytest.MonkeyPatch,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        fetched: list[str] = []
        monkeypatch.setattr(
            module_packaging, 'resolve_source', lambda *a, **k: fetched.append('x')
        )

        with pytest.raises(SystemExit) as refusal:
            run()

        assert refusal.value.code == 1
        assert f'sh scripts/module.sh {command} ' in capsys.readouterr().out
        assert fetched == []

    def test_the_script_itself_is_let_through(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv('INVENTARI_MODULE_SCRIPT', '1')

        module_packaging._refuse_outside_the_module_script('install')

    def test_the_build_from_source_is_not_refused(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.delenv('INVENTARI_PUBLISHED_IMAGES')

        module_packaging._refuse_outside_the_module_script('install')

    def test_the_images_file_marks_the_backend(self) -> None:
        compose = (_REPO_ROOT / 'docker-compose.images.yml').read_text(encoding='utf-8')

        assert 'INVENTARI_PUBLISHED_IMAGES: "true"' in compose


class TestStage:
    def test_it_hands_over_the_screens_and_changes_no_tree(self, trees: Path) -> None:
        into = trees / 'stage'
        into.mkdir()

        module_packaging.stage_module(
            str(_package(trees)), None, into, allow_unsigned=True
        )

        assert (into / 'name').read_text() == 'donation_drive'
        assert (into / 'commit').read_text() == ''
        assert (into / 'screens/donation_drive/module.ts').read_text() == '0.1.0'
        assert _files(trees / 'backend', trees / 'frontend') == []
        assert not (trees / 'tracking.json').exists()

    def test_a_module_without_screens_hands_over_none(self, trees: Path) -> None:
        into = trees / 'stage'
        into.mkdir()

        module_packaging.stage_module(
            str(_package(trees, frontend=False)), None, into, allow_unsigned=True
        )

        assert not (into / 'screens').exists()

    @pytest.mark.parametrize(
        'backend, allow_unsigned',
        [('', False), ('import subprocess\n', True), ('import no_such_thing\n', True)],
        ids=['unsigned', 'unsafe', 'unimportable'],
    )
    def test_a_refused_package_hands_over_nothing(
        self, trees: Path, backend: str, allow_unsigned: bool
    ) -> None:
        into = trees / 'stage'
        into.mkdir()

        with pytest.raises(SystemExit):
            module_packaging.stage_module(
                str(_package(trees, backend=backend)),
                None,
                into,
                allow_unsigned=allow_unsigned,
            )

        assert list(into.iterdir()) == []

    def test_an_upgrade_is_checked_as_one(self, trees: Path) -> None:
        into = trees / 'stage'
        into.mkdir()

        with pytest.raises(SystemExit):
            module_packaging.stage_module(
                str(_package(trees)), None, into, allow_unsigned=True, upgrade=True
            )

        assert list(into.iterdir()) == []


def test_a_revision_that_moved_since_the_check_installs_nothing(
    trees: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    package = _package(trees)
    monkeypatch.setattr(
        module_packaging, 'resolve_source', lambda *a: (package, False, 'b' * 40)
    )

    with pytest.raises(SystemExit):
        module_packaging.install_module(
            'x.git', 'v1', allow_unsigned=True, expect_commit='a' * 40
        )

    assert _files(trees / 'backend', trees / 'frontend') == []


def test_an_upgrade_whose_migration_fails_leaves_the_old_files(
    trees: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    module_packaging.install_module(str(_package(trees)), allow_unsigned=True)
    tracked = (trees / 'tracking.json').read_text(encoding='utf-8')
    before = _files(trees / 'backend', trees / 'frontend')

    def fail(*args, **kwargs):
        raise RuntimeError('relation does not exist')

    monkeypatch.setattr(
        'app.core.module_migrations.module_migrations_dir', lambda name: trees
    )
    monkeypatch.setattr('app.core.module_migrations.run_module_migrations', fail)

    with pytest.raises(SystemExit):
        _module_upgrade.upgrade_module(
            str(_package(trees, '0.2.0')), allow_unsigned=True
        )

    assert _files(trees / 'backend', trees / 'frontend') == before
    assert (trees / 'frontend/donation_drive/module.ts').read_text() == '0.1.0'
    assert (trees / 'tracking.json').read_text(encoding='utf-8') == tracked


def test_checking_an_uninstall_removes_nothing(trees: Path) -> None:
    module_packaging.install_module(str(_package(trees)), allow_unsigned=True)
    before = _files(trees / 'backend', trees / 'frontend')

    module_packaging.uninstall_module('donation_drive', check=True)

    assert _files(trees / 'backend', trees / 'frontend') == before
    assert (
        'donation_drive'
        in json.loads((trees / 'tracking.json').read_text(encoding='utf-8'))['modules']
    )


def test_the_published_images_are_told_no_compose_steps(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv('INVENTARI_DEPLOYMENT', 'production')
    monkeypatch.setenv('INVENTARI_PUBLISHED_IMAGES', 'true')

    assert _module_meta.deployment_steps(backend=True, frontend=True) == []
    # `.env` names the files there; `-f docker-compose.prod.yml` would leave them.
    assert _module_meta.compose_command() == 'docker compose'


def test_the_script_reaches_the_stage_through_the_command_line(trees: Path) -> None:
    into = trees / 'stage'
    into.mkdir()

    result = CliRunner().invoke(
        module_app,
        ['stage', str(_package(trees)), '--into', str(into), '--allow-unsigned'],
    )

    assert result.exit_code == 0, result.output
    assert (into / 'name').read_text() == 'donation_drive'


def test_the_list_of_rejected_modules_is_nothing_else(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr('app.cli.bootstrap_db', lambda: None)
    monkeypatch.setattr(
        module_registry,
        'get_rejected_modules',
        lambda: [RejectedModule('donation_drive', 'module import failed')],
    )

    result = CliRunner().invoke(module_app, ['list', '--rejected'])

    assert result.exit_code == 0, result.output
    assert 'donation_drive: module import failed' in result.output
    assert 'Registered Modules' not in result.output
