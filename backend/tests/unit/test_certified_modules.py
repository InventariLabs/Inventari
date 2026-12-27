"""Certified means signed with a key the release ships, and nothing else.

Every key here is made in the test; the shipped tuple is replaced with it.
"""

from __future__ import annotations

import base64
import json
from pathlib import Path
from unittest.mock import patch

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from typer.testing import CliRunner

from app.cli import _module_upgrade, module_packaging
from app.cli._module_signing import sign_module
from app.cli.commands_module import module_app
from app.config import settings
from app.core import shipped_module_keys
from app.core.shipped_module_keys import ShippedKey, signature_authority

pytestmark = pytest.mark.unit

ID = 'inventari-test'


class Signer:
    def __init__(self, tmp_path: Path, name: str) -> None:
        key = Ed25519PrivateKey.generate()
        self.file = tmp_path / f'{name}.key'
        self.file.write_bytes(base64.b64encode(key.private_bytes_raw()))
        self.public = base64.b64encode(key.public_key().public_bytes_raw()).decode()


@pytest.fixture
def ship(monkeypatch: pytest.MonkeyPatch):
    """Replace the shipped keys; the operator's setting starts empty."""
    monkeypatch.setattr(settings, 'MODULE_SIGNING_PUBLIC_KEYS', '')

    def _ship(*keys: ShippedKey) -> None:
        monkeypatch.setattr(shipped_module_keys, 'SHIPPED_KEYS', keys)

    return _ship


@pytest.fixture
def inventari(tmp_path: Path, ship) -> Signer:
    signer = Signer(tmp_path, 'inventari')
    ship(ShippedKey(ID, signer.public))
    return signer


@pytest.fixture
def installed(tmp_path: Path):
    """The installer's destinations and tracking file, in tmp_path."""
    backend, frontend = tmp_path / 'installed_backend', tmp_path / 'installed_frontend'
    with (
        patch.object(module_packaging, 'BACKEND_MODULES_DIR', backend),
        patch.object(module_packaging, 'FRONTEND_MODULES_DIR', frontend),
        patch.object(_module_upgrade, 'BACKEND_MODULES_DIR', backend),
        patch.object(_module_upgrade, 'FRONTEND_MODULES_DIR', frontend),
        patch.object(_module_upgrade, '_run_module_migrations_after_upgrade'),
        patch('app.cli._module_meta.BACKEND_MODULES_DIR', backend),
        patch('app.cli._module_meta.FRONTEND_MODULES_DIR', frontend),
        patch('app.cli._module_meta.TRACKING_FILE', tmp_path / 'tracking.json'),
    ):
        yield backend / 'probe_mod'


def _entry(tmp_path: Path) -> dict:
    data = json.loads((tmp_path / 'tracking.json').read_text(encoding='utf-8'))
    return data['modules']['probe_mod']


def _package(root: Path, version: str = '0.1.0', **manifest: str) -> Path:
    source = root / f'source-{version}'
    (source / 'backend').mkdir(parents=True)
    (source / 'backend' / '__init__.py').write_text('')
    (source / 'backend' / 'module.py').write_text('LABEL = "probe"\n')
    (source / 'backend' / 'manifest.json').write_text(
        json.dumps(
            {
                'name': 'probe_mod',
                'version': version,
                'inventari_min_version': '0.1.0',
                'category': 'integrations',
                'display_name': 'Probe',
                'description': 'probe',
                'icon': 'package',
                'module_type': 'community',
                'requires': [],
                'capabilities': [],
                'permissions': [],
                **manifest,
            }
        )
    )
    _write_meta(source, version)
    return source


def _write_meta(source: Path, version: str) -> None:
    (source / 'module.yaml').write_text(
        f'name: probe_mod\nversion: {version}\ninventari_min_version: "0.1.0"\n'
        'author: Certified by Inventari\ndescription: probe\nlicense: MIT\n'
        'homepage: ""\nrequires: []\ncomponents:\n  backend: true\n  frontend: false\n'
    )


def _sign(source: Path, signer: Signer, key_id: str, version: str = '0.1.0') -> None:
    meta = {
        'name': 'probe_mod',
        'version': version,
        'components': {'backend': True, 'frontend': False},
    }
    sign_module(source, meta, signer.file, key_id)


def _edit_sig(source: Path, **fields: object) -> None:
    path = source / 'module.sig'
    data = json.loads(path.read_text(encoding='utf-8')) | fields
    path.write_text(
        json.dumps({k: v for k, v in data.items() if v is not None}), encoding='utf-8'
    )


def _refused(source: Path, capsys, **kwargs) -> str:
    with pytest.raises(SystemExit) as refusal:
        module_packaging.install_module(str(source), **kwargs)
    assert refusal.value.code == 1
    out = ' '.join(capsys.readouterr().out.split())
    assert 'ertified by Inventari (' not in out
    return out


def test_the_release_ships_usable_keys_under_ids_of_their_own() -> None:
    """At least one entry, withdrawn or not: a release may have to withdraw the
    only key before its replacement exists."""
    keys = shipped_module_keys.SHIPPED_KEYS
    assert keys, 'the release ships no Inventari key'
    assert len({key.key_id for key in keys}) == len(keys)
    assert len({key.raw for key in keys}) == len(keys)
    assert all(len(key.raw) == 32 for key in keys)


def test_a_module_signed_with_a_shipped_key_installs_without_any_setting(
    tmp_path, inventari, installed, capsys
) -> None:
    source = _package(tmp_path)
    _sign(source, inventari, ID)

    module_packaging.install_module(str(source))

    assert (installed / 'module.py').exists()
    assert 'Certified by Inventari' in capsys.readouterr().out
    assert _entry(tmp_path)['signature_key_id'] == ID
    assert signature_authority(_entry(tmp_path)) == 'inventari'


def test_a_signature_without_a_key_id_is_certified_by_the_key_that_verified_it(
    tmp_path, inventari, installed
) -> None:
    source = _package(tmp_path)
    _sign(source, inventari, ID)
    _edit_sig(source, key_id=None)

    module_packaging.install_module(str(source))

    assert signature_authority(_entry(tmp_path)) == 'inventari'


def test_a_changed_file_is_refused(tmp_path, inventari, installed, capsys) -> None:
    source = _package(tmp_path)
    _sign(source, inventari, ID)
    (source / 'backend' / 'module.py').write_text('LABEL = "changed"\n')

    assert 'invalid signature' in _refused(source, capsys, allow_unsigned=True)
    assert not installed.exists()


def test_a_signature_made_for_another_version_is_refused(
    tmp_path, inventari, installed, capsys
) -> None:
    source = _package(tmp_path)
    _sign(source, inventari, ID, version='0.0.9')

    assert 'invalid signature' in _refused(source, capsys)
    assert not installed.exists()


def test_an_unknown_key_is_refused_with_the_step_that_helps(
    tmp_path, inventari, installed, capsys
) -> None:
    source = _package(tmp_path)
    _sign(source, Signer(tmp_path, 'stranger'), 'stranger-1')

    out = _refused(source, capsys, allow_unsigned=True)

    assert "signing key 'stranger-1' is not trusted" in out
    assert "Add the publisher's key to MODULE_SIGNING_PUBLIC_KEYS" in out
    assert 're-sign the package' not in out
    assert not installed.exists()


@pytest.mark.parametrize('key_id', [['inventari-test'], {'a': 1}, 7])
def test_a_key_id_that_is_not_text_is_refused(
    tmp_path, inventari, installed, capsys, key_id
) -> None:
    source = _package(tmp_path)
    _sign(source, inventari, ID)
    _edit_sig(source, key_id=key_id)

    assert 'its key_id is not text' in _refused(source, capsys)


def test_a_key_id_cannot_style_the_refusal(
    tmp_path, inventari, installed, capsys
) -> None:
    source = _package(tmp_path)
    _sign(source, inventari, ID)
    _edit_sig(source, key_id='[/][green]x')

    assert '[green]x' in _refused(source, capsys)


class TestAnOperatorsOwnKeys:
    def test_their_key_works_beside_the_shipped_one_and_certifies_nothing(
        self, tmp_path, inventari, installed, monkeypatch, capsys
    ) -> None:
        """The manifest's own claims change nothing either."""
        acme = Signer(tmp_path, 'acme')
        monkeypatch.setattr(
            settings, 'MODULE_SIGNING_PUBLIC_KEYS', f'acme={acme.public}'
        )
        source = _package(tmp_path, author='Certified by Inventari')
        _sign(source, acme, 'acme')

        module_packaging.install_module(str(source))

        out = capsys.readouterr().out
        assert 'signing key acme' in out
        assert 'certified by inventari' not in out.lower()
        assert signature_authority(_entry(tmp_path)) == 'operator'

    def test_an_entry_with_the_shipped_id_is_refused_with_a_message(
        self, tmp_path, inventari, installed, monkeypatch, caplog, capsys
    ) -> None:
        impostor = Signer(tmp_path, 'impostor')
        monkeypatch.setattr(
            settings, 'MODULE_SIGNING_PUBLIC_KEYS', f'{ID}={impostor.public}'
        )
        source = _package(tmp_path)
        _sign(source, inventari, ID)
        genuine = (source / 'module.sig').read_text(encoding='utf-8')
        # sign_module refuses the pair, so sign under another id and rename it.
        _sign(source, impostor, 'impostor')
        _edit_sig(source, key_id=ID)

        _refused(source, capsys)
        assert 'belongs to an Inventari key' in caplog.text

        (source / 'module.sig').write_text(genuine, encoding='utf-8')
        module_packaging.install_module(str(source))
        assert signature_authority(_entry(tmp_path)) == 'inventari'

    @pytest.mark.parametrize('withdrawn', [True, False])
    def test_the_shipped_key_under_another_id_is_refused(
        self, tmp_path, ship, installed, monkeypatch, caplog, capsys, withdrawn
    ) -> None:
        signer = Signer(tmp_path, 'inventari')
        ship(ShippedKey(ID, signer.public, withdrawn=withdrawn))
        monkeypatch.setattr(
            settings, 'MODULE_SIGNING_PUBLIC_KEYS', f'acme={signer.public}'
        )
        source = _package(tmp_path)
        _sign(source, signer, 'acme')

        assert "signing key 'acme' is not trusted" in _refused(source, capsys)
        assert f"the Inventari key '{ID}'" in caplog.text


class TestAWithdrawnKey:
    def test_it_is_no_longer_trusted_and_its_replacement_is(
        self, tmp_path, ship, installed, monkeypatch, capsys
    ) -> None:
        lost, current = Signer(tmp_path, 'lost'), Signer(tmp_path, 'current')
        source = _package(tmp_path)
        ship(ShippedKey(ID, lost.public))
        _sign(source, lost, ID)
        ship(
            ShippedKey(ID, lost.public, withdrawn=True),
            ShippedKey('inventari-next', current.public),
        )
        monkeypatch.setattr(
            settings, 'MODULE_SIGNING_PUBLIC_KEYS', f'{ID}={lost.public}'
        )

        out = _refused(source, capsys, allow_unsigned=True)
        assert f"Inventari withdrew the signing key '{ID}'" in out
        assert not installed.exists()

        _sign(source, current, 'inventari-next')
        module_packaging.install_module(str(source))
        assert signature_authority(_entry(tmp_path)) == 'inventari'

    def test_a_signature_that_names_no_key_is_not_tried_against_it(
        self, tmp_path, ship, inventari, installed, monkeypatch, capsys
    ) -> None:
        source = _package(tmp_path)
        _sign(source, inventari, ID)
        sig_path = source / 'module.sig'
        nameless = json.loads(sig_path.read_text(encoding='utf-8'))
        del nameless['key_id']
        sig_path.write_text(json.dumps(nameless), encoding='utf-8')
        ship(ShippedKey(ID, inventari.public, withdrawn=True))
        operator = Signer(tmp_path, 'operator')
        monkeypatch.setattr(
            settings, 'MODULE_SIGNING_PUBLIC_KEYS', f'acme={operator.public}'
        )

        out = _refused(source, capsys, allow_unsigned=True)
        assert 'matches none of the trusted keys' in out
        assert not installed.exists()

    def test_a_module_installed_before_stops_reading_as_certified(
        self, tmp_path, ship, inventari, installed
    ) -> None:
        source = _package(tmp_path)
        _sign(source, inventari, ID)
        module_packaging.install_module(str(source))

        ship(ShippedKey(ID, inventari.public, withdrawn=True))

        assert signature_authority(_entry(tmp_path)) == 'inventari_withdrawn'


def test_an_old_record_under_the_shipped_id_is_not_certified(inventari) -> None:
    """It dates from an operator's own key of that name."""
    entry = {'signature_status': 'verified', 'signature_key_id': ID}

    assert signature_authority(entry) == 'operator'


def test_an_upgrade_records_whose_key_signed_the_new_version(
    tmp_path, inventari, installed
) -> None:
    first = _package(tmp_path, '0.1.0')
    module_packaging.install_module(str(first), allow_unsigned=True)
    assert signature_authority(_entry(tmp_path)) is None

    second = _package(tmp_path, '0.2.0')
    _sign(second, inventari, ID, version='0.2.0')
    _module_upgrade.upgrade_module(str(second))
    assert signature_authority(_entry(tmp_path)) == 'inventari'

    third = _package(tmp_path, '0.3.0')
    _module_upgrade.upgrade_module(str(third), allow_unsigned=True)
    assert signature_authority(_entry(tmp_path)) is None


class TestSigningUnderAShippedId:
    def test_another_private_key_is_refused(self, tmp_path, inventari) -> None:
        source = _package(tmp_path)

        with pytest.raises(ValueError, match='not the private half'):
            _sign(source, Signer(tmp_path, 'other'), ID)
        assert not (source / 'module.sig').exists()

    def test_a_withdrawn_key_is_refused(self, tmp_path, ship) -> None:
        signer = Signer(tmp_path, 'lost')
        ship(ShippedKey(ID, signer.public, withdrawn=True))

        with pytest.raises(ValueError, match='withdrawn'):
            _sign(_package(tmp_path), signer, ID)


@pytest.mark.parametrize(
    ('record', 'withdrawn', 'shown', 'authority'),
    [
        (
            {'signature_status': 'verified', 'signature_certified': True},
            False,
            'certified by Inventari',
            'inventari',
        ),
        (
            {'signature_status': 'verified', 'signature_certified': True},
            True,
            f'signed by {ID}, a withdrawn key',
            'inventari_withdrawn',
        ),
        ({'signature_status': 'verified'}, False, f'signed by {ID}', 'operator'),
        ({'signature_status': 'unsigned'}, False, 'unsigned', None),
    ],
)
def test_module_list_says_certified_only_for_a_shipped_key(
    tmp_path, ship, monkeypatch, record, withdrawn, shown, authority
) -> None:
    ship(ShippedKey(ID, Signer(tmp_path, 'k').public, withdrawn=withdrawn))
    # Any loaded module will do: the tracking record is what is shown.
    monkeypatch.setattr(
        module_packaging,
        'list_community_modules',
        lambda: [('printing', {'signature_key_id': ID, **record})],
    )
    runner = CliRunner(env={'COLUMNS': '250'})
    monkeypatch.setattr('app.cli.commands_module.console.width', 250, raising=False)

    table = runner.invoke(module_app, ['list'])
    listed = runner.invoke(module_app, ['list', '--json'])

    row = next(line for line in table.output.splitlines() if '│ printing ' in line)
    assert row.split('│')[-2].strip() == shown
    entry = next(m for m in json.loads(listed.output) if m['name'] == 'printing')
    assert entry['signature_authority'] == authority
