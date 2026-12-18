"""The cured-meats example builds a trade add-on on production's entry points.

``examples/cured_meats`` is the module ``MODULES_GUIDE.md`` points to for
building on production: curing salt per kilogram of meat within the nitrite
limit, kept on the recipe; a batch sized from the meat on the scale; a log on
the batch fed by production's events; the statement a cured meat's label
carries. It is installed here the way a community module is — the ``module
install`` command, unsigned, with the safety scan on and outside the trusted
set — and every entry point it uses is then exercised through production's
own doors. When one of them changes shape, this is the file that says so.
"""

from __future__ import annotations

import importlib
import json
import os
import re
import shutil
import sys
from collections.abc import Iterator
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session
from typer.testing import CliRunner

from app.cli import _module_meta, module_packaging
from app.core._registry_class import ModuleRegistry
from app.core.context import build_module_context
from app.core.contracts import UserContextDTO
from app.core.exceptions import ValidationException
from app.core.module_registry import module_registry
from app.core.module_safety import REPO_SHIPPED_MODULES, TRUSTED_SHIPPED_MODULES
from app.core.module_safety_analysis import analyze_module_safety
from app.core.public_api import core_api
from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.maker.maker_api import maker_api
from manage import app as cli
from tests.integration._shelf import post_on_shelf, run_in_async_session

from .test_a_trade_module_builds_on_the_production_door import _Curing

MODULE = 'cured_meats'

pytestmark = pytest.mark.integration


def _example_package() -> Path:
    """The package as it sits in the repository, next to the platform.

    A missing package is a failure, not a skip: a skipped guard reads as a
    green one.
    """
    root = os.environ.get('INVENTARI_REPO_ROOT')
    repo = Path(root) if root else Path(__file__).resolve().parents[6]
    package = repo / 'examples' / MODULE
    if not (package / 'module.yaml').is_file():
        pytest.fail(f'the example is not at {package}')
    return package


@dataclass(frozen=True)
class _Installed:
    backend: Path
    frontend: Path
    output: str


@pytest.fixture(scope='module')
def installed(
    tmp_path_factory: pytest.TempPathFactory, setup_test_db: Engine
) -> Iterator[_Installed]:
    """The example, installed by the CLI into an installation of its own."""
    root = tmp_path_factory.mktemp('installation')
    backend = root / 'backend_modules'
    frontend = root / 'frontend_modules'
    backend.mkdir()
    frontend.mkdir()
    # The installer's dependency check looks for the production module's
    # directory in the installation the package goes into.
    (backend / 'maker').mkdir()

    with pytest.MonkeyPatch.context() as patch:
        for target in (_module_meta, module_packaging):
            patch.setattr(target, 'BACKEND_MODULES_DIR', backend)
            patch.setattr(target, 'FRONTEND_MODULES_DIR', frontend)
        patch.setattr(_module_meta, 'TRACKING_FILE', root / 'tracking.json')
        patch.setattr(_module_meta, 'LEGACY_TRACKING_FILE', root / 'legacy.json')

        result = CliRunner().invoke(
            cli, ['module', 'install', str(_example_package()), '--allow-unsigned']
        )
        assert result.exit_code == 0, result.output

        import app.modules as app_modules

        patch.setattr(
            app_modules, '__path__', [str(backend), *list(app_modules.__path__)]
        )
        before = set(sys.modules)
        # What startup does with a module it finds on disk: the manifest, the
        # safety scan, the import, the catalogue.
        registry = ModuleRegistry()
        maker = module_registry.get('maker')
        assert maker is not None
        registry.register(maker)
        registry.discover_modules(base_path=backend)
        rejected = {r.module_name: r.reason for r in registry.get_rejected_modules()}
        assert MODULE not in rejected, rejected[MODULE]
        loaded = registry.get(MODULE)
        assert loaded is not None
        assert not loaded.metadata.is_trusted
        try:
            yield _Installed(backend / MODULE, frontend / MODULE, result.output)
        finally:
            for name in set(sys.modules) - before:
                if name == f'app.modules.{MODULE}' or name.startswith(
                    f'app.modules.{MODULE}.'
                ):
                    del sys.modules[name]


@pytest.fixture
def mk_org(h: ModuleTestHelper) -> Organization:
    """An organization where the add-on is switched on, as an installed one is."""
    return h.create_org(
        'Butcher',
        ['core', 'items', 'locations', 'categories', 'stats', 'maker', MODULE],
    )


@pytest.fixture
def example(installed: _Installed) -> Iterator[Any]:
    """The module's seams plugged in for the length of a test."""
    seams = importlib.import_module(f'app.modules.{MODULE}.seams')
    seams.register_seams()
    active = [True]
    captured: dict[str, Any] = {}

    class _Context:
        """What the module's ``start`` needs of the context it is handed."""

        def subscribe(self, event: str, handler: Any) -> None:
            captured[event] = handler

        def tenant_session(self, organization_id: str) -> Any:
            return build_module_context(None, None).tenant_session(organization_id)

    seams.start(_Context())
    for event, handler in captured.items():

        async def route(payload: Any, handler: Any = handler) -> None:
            if active[0]:
                await handler(payload)

        core_api.events.subscribe(event, route)
    yield seams
    active[0] = False

    async def nothing(*_args: Any) -> None:
        return None

    maker_api.register_label_rules(MODULE, nothing)


@pytest.fixture
def curing(db_session: Session, mk_org: Organization) -> _Curing:
    return _Curing(db_session, mk_org)


@pytest.fixture
def context(mk_user: User) -> UserContextDTO:
    return UserContextDTO(id=mk_user.id, organization_id=mk_user.organization_id)


def _entries(own: dict[str, object]) -> list[dict[str, Any]]:
    log = own['log']
    assert isinstance(log, list)
    return log


class TestItInstallsAsACommunityModule:
    def test_the_installer_scans_it_and_it_is_not_one_of_ours(
        self, installed: _Installed
    ) -> None:
        assert 'Backend validation passed' in installed.output
        assert MODULE not in REPO_SHIPPED_MODULES
        assert MODULE not in TRUSTED_SHIPPED_MODULES
        assert (
            analyze_module_safety(installed.backend, ['database'], use_cache=False)
            == []
        )

    def test_the_production_door_opens_only_with_the_declared_dependency(
        self, installed: _Installed, tmp_path: Path
    ) -> None:
        copy = tmp_path / MODULE
        shutil.copytree(installed.backend, copy)
        manifest = json.loads((copy / 'manifest.json').read_text(encoding='utf-8'))
        manifest['requires'] = []
        (copy / 'manifest.json').write_text(json.dumps(manifest), encoding='utf-8')

        refused = {
            finding.subject
            for finding in analyze_module_safety(copy, ['database'], use_cache=False)
            if finding.kind == 'off_surface_import'
        }

        assert refused == {'app.modules.maker.maker_api'}

    def test_its_screens_import_only_the_module_sdk(
        self, installed: _Installed
    ) -> None:
        sources = sorted(
            [*installed.frontend.rglob('*.ts'), *installed.frontend.rglob('*.tsx')]
        )
        assert sources, 'the frontend half did not land'
        specifiers = {
            match
            for source in sources
            for match in re.findall(
                r"""(?:from|import)\s*\(?\s*["']([^"']+)["']""",
                source.read_text(encoding='utf-8'),
            )
        }
        outside = {
            spec
            for spec in specifiers
            if spec.startswith('@/') and spec != '@/module-sdk'
        }
        packages = {spec for spec in specifiers if not spec.startswith(('@/', '.'))}

        assert outside == set()
        assert packages <= {'react', 'react-i18next'}


class TestACuredBatchFromTheScale:
    def test_the_recipe_the_label_the_batch_and_its_log(
        self,
        client: TestClient,
        async_engine_fixture: AsyncEngine,
        mk_auth_headers: dict[str, str],
        mk_input_loc: StorageLocation,
        mk_output_loc: StorageLocation,
        curing: _Curing,
        context: UserContextDTO,
        example: Any,
    ) -> None:
        router = importlib.import_module(f'app.modules.{MODULE}.router')
        org = curing.org.id

        async def _set_up(db: AsyncSession) -> tuple[UUID, str | None]:
            from app.core.contracts import RecipeInputDTO, RecipeLineInputDTO

            recipe_id = await maker_api.create_recipe_async(
                db,
                org,
                context,
                RecipeInputDTO(
                    output_template_id=curing.sausage.id,
                    name='Sausage',
                    batch_yield_qty=Decimal('9'),
                    batch_yield_uom_id=curing.kg,
                    lines=[
                        RecipeLineInputDTO(
                            child_template_id=curing.meat.id,
                            qty_per_batch=Decimal('10'),
                            unit='kg',
                            uom_id=curing.kg,
                        ),
                        RecipeLineInputDTO(
                            child_template_id=curing.salt.id,
                            qty_per_batch=Decimal('250'),
                            unit='g',
                            uom_id=curing.g,
                        ),
                    ],
                ),
            )
            # Above the nitrite limit the module refuses to keep the amount.
            with pytest.raises(ValidationException):
                await router.set_recipe_settings(
                    recipe_id,
                    router.RecipeSettings(
                        base_template_id=curing.meat.id, salt_g_per_kg=Decimal('31')
                    ),
                    db=db,
                    org_id=org,
                )
            await router.set_recipe_settings(
                recipe_id,
                router.RecipeSettings(
                    base_template_id=curing.meat.id, salt_g_per_kg=Decimal('25')
                ),
                db=db,
                org_id=org,
            )
            label = await maker_api.label_text_async(db, org, curing.sausage.id, 'en')
            return recipe_id, label

        recipe_id, label = run_in_async_session(async_engine_fixture, _set_up)

        # The label is composed by production, with the statement the module
        # added after the list.
        assert label == (
            'Ingredients: Pork shoulder, Curing salt. '
            'Cured with nitrite curing salt: 25 g per kg of meat.'
        )

        # Stock for 25 kg of meat and the salt that follows it.
        post_on_shelf(
            client,
            mk_auth_headers,
            curing.meat,
            mk_input_loc.id,
            100,
            purchase_price='8',
        )
        post_on_shelf(
            client,
            mk_auth_headers,
            curing.salt,
            mk_input_loc.id,
            5000,
            purchase_price='0.01',
        )

        async def _make(db: AsyncSession) -> Any:
            return await router.make_batch(
                recipe_id,
                router.MakeBatch(
                    output_template_id=curing.sausage.id,
                    output_location_id=mk_output_loc.id,
                    meat_kg=Decimal('25'),
                ),
                db=db,
                org_id=org,
                user=context,
            )

        made = run_in_async_session(async_engine_fixture, _make)

        assert made.salt_g == Decimal('625.0')
        batch = client.get(
            f'/api/v1/maker/production/orders/{made.batch_id}', headers=mk_auth_headers
        ).json()
        assert Decimal(str(batch['planned_qty'])) == Decimal('22.5')
        assert batch['meta_data'][MODULE]['salt_g'] == '625.0'

        # Production announces the start; the module writes it in the log.
        started = client.post(
            f'/api/v1/maker/production/orders/{made.batch_id}/start',
            headers=mk_auth_headers,
            json={},
        )
        assert started.status_code == 200, started.text

        async def _log(db: AsyncSession) -> list[dict[str, Any]]:
            own = await maker_api.get_module_data_async(
                db, org, 'batch', made.batch_id, MODULE
            )
            await router.add_reading(
                made.batch_id,
                router.Reading(temperature_c=Decimal('68.5'), note='core'),
                db=db,
                org_id=org,
            )
            return _entries(own)

        before_reading = run_in_async_session(async_engine_fixture, _log)
        assert [entry['event'] for entry in before_reading] == ['batch_started']

        async def _after(db: AsyncSession) -> list[str]:
            own = await maker_api.get_module_data_async(
                db, org, 'batch', made.batch_id, MODULE
            )
            return [entry['event'] for entry in _entries(own)]

        assert run_in_async_session(async_engine_fixture, _after) == [
            'batch_started',
            'reading',
        ]

        async def _read_back(db: AsyncSession) -> list[str]:
            read = await router.get_batch_log(made.batch_id, db=db, org_id=org)
            return [str(entry['event']) for entry in read.log]

        assert run_in_async_session(async_engine_fixture, _read_back) == [
            'batch_started',
            'reading',
        ]

    def test_a_batch_that_was_not_made_with_the_calculator_has_no_log(
        self,
        async_engine_fixture: AsyncEngine,
        curing: _Curing,
        context: UserContextDTO,
        example: Any,
    ) -> None:
        router = importlib.import_module(f'app.modules.{MODULE}.router')

        async def _add(db: AsyncSession) -> None:
            await router.add_reading(
                UUID(int=1),
                router.Reading(temperature_c=Decimal('1')),
                db=db,
                org_id=curing.org.id,
            )

        with pytest.raises(LookupError):
            run_in_async_session(async_engine_fixture, _add)
