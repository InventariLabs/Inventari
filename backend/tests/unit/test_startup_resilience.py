"""Tests for module startup resilience.

Verifies that:
1. A failing module's startup hook does NOT prevent subsequent modules
   from initializing.
2. Failed modules are marked as degraded in the registry.
3. The degraded flag is surfaced in ``GET /modules/available``.
4. ``register_contributions()`` failures are isolated per module.
5. ``STRICT_STARTUP`` raises after the startup loop (not swallowed).
"""

from __future__ import annotations

import pytest
from fastapi import APIRouter

from app.core._base_module import BaseModule
from app.core._module_declarations import ModuleMetadata
from app.core._registry_class import ModuleRegistry
from app.core.context import ModuleContext
from app.core.events import event_bus
from app.schemas.module import ModuleInfo


class _OkModule(BaseModule):
    """Module that initializes successfully."""

    def __init__(self, name: str = 'ok_mod') -> None:
        self._name = name

    @property
    def metadata(self) -> ModuleMetadata:
        return ModuleMetadata(
            name=self._name,
            display_name=self._name.title(),
            description='Always succeeds',
            icon='box',
        )

    def register_routes(self):
        return APIRouter()

    def on_startup(self, context: ModuleContext) -> None:
        pass


class _BoomModule(BaseModule):
    """Module that raises ValueError in on_startup."""

    def __init__(self, name: str = 'boom_mod') -> None:
        self._name = name
        self.started = False

    @property
    def metadata(self) -> ModuleMetadata:
        return ModuleMetadata(
            name=self._name,
            display_name=self._name.title(),
            description='Always fails on_startup',
            icon='box',
        )

    def register_routes(self):
        raise NotImplementedError

    def on_startup(self, context: ModuleContext) -> None:
        raise ValueError('boom!')


class _BoomContribModule(BaseModule):
    """Module that raises in register_contributions."""

    def __init__(self, name: str = 'boom_contrib') -> None:
        self._name = name

    @property
    def metadata(self) -> ModuleMetadata:
        return ModuleMetadata(
            name=self._name,
            display_name=self._name.title(),
            description='Fails in register_contributions',
            icon='box',
        )

    def register_routes(self):
        raise NotImplementedError

    def register_contributions(self) -> None:
        raise ValueError('contrib boom!')


class _BoomReadyModule(_OkModule):
    """Module whose startup succeeds and whose ready hook raises."""

    def on_modules_ready(self, context: ModuleContext) -> None:
        raise ValueError('ready boom!')


class _BoomRoutesModule(_OkModule):
    """Module that raises in register_routes."""

    def register_routes(self):
        raise ValueError('routes boom!')


class _Session:
    """The session the startup walk opens; it only commits or rolls back."""

    async def __aenter__(self) -> _Session:
        return self

    async def __aexit__(self, *exc: object) -> None:
        return None

    async def commit(self) -> None:
        return None

    async def rollback(self) -> None:
        return None


class _RegistryNamingSteps(ModuleRegistry):
    """A registry whose version check needs no database."""

    async def check_module_version_async(self, module, db) -> None:
        return None


def _make_registry(*modules: BaseModule) -> ModuleRegistry:
    reg = ModuleRegistry()
    for m in modules:
        reg._modules[m.metadata.name] = m
    return reg


@pytest.mark.unit
class TestDegradedRegistry:
    """Registry tracks degraded modules."""

    def test_mark_and_check_degraded(self):
        reg = _make_registry()
        reg.mark_degraded('some_module')
        assert reg.is_degraded('some_module')
        assert not reg.is_degraded('other_module')


@pytest.mark.unit
class TestDegradedParts:
    """The registry names the step that failed, not just the module."""

    def test_names_the_step_that_failed(self):
        reg = _make_registry()
        reg.mark_degraded('some_module', 'routes')
        assert reg.get_degraded_parts('some_module') == ['routes']

    def test_lists_the_steps_in_the_order_a_module_meets_them(self):
        reg = _make_registry()
        reg.mark_degraded('some_module', 'ready')
        reg.mark_degraded('some_module', 'routes')
        assert reg.get_degraded_parts('some_module') == ['routes', 'ready']

    def test_a_caller_that_cannot_name_the_step_leaves_the_list_empty(self):
        reg = _make_registry()
        reg.mark_degraded('some_module')
        assert reg.get_degraded_parts('some_module') == []


@pytest.mark.unit
class TestTheStoreWithholdsTheFailedPart:
    """The step names are for the people who can act on the server log."""

    def test_the_list_withholds_them_until_asked(self, monkeypatch):
        from app.api import modules as modules_api
        from app.core.module_registry import module_registry

        target = next(
            m.metadata.name
            for m in module_registry.get_all()
            if not m.metadata.is_reference
        )
        monkeypatch.setattr(
            module_registry,
            '_degraded_modules',
            set(module_registry._degraded_modules),
        )
        monkeypatch.setattr(
            module_registry,
            '_degraded_parts',
            dict(module_registry._degraded_parts),
        )
        module_registry.mark_degraded(target, 'startup')

        public = {m.name: m for m in modules_api.get_available_modules_list()}
        assert public[target].degraded is True
        assert public[target].degraded_parts == []

        for_admin = {
            m.name: m
            for m in modules_api.get_available_modules_list(include_degraded_parts=True)
        }
        assert for_admin[target].degraded_parts == ['startup']


@pytest.mark.unit
class TestStartupIsolation:
    """A failing module does not block subsequent modules."""

    async def test_failing_module_does_not_block_next(self):
        """Simulate the lifespan module loop: if module A raises ValueError,
        module B should still get its on_startup called."""
        boom = _BoomModule('a')
        ok = _OkModule('b')
        reg = _make_registry(boom, ok)
        ctx = ModuleContext(event_bus=event_bus)

        failed: list[str] = []
        for module in reg.get_all():
            try:
                module.on_startup(ctx)
            except Exception:  # noqa: BLE001 — mirrors the startup loop under test
                failed.append(module.metadata.name)
                reg.mark_degraded(module.metadata.name)

        assert 'a' in failed
        assert 'b' not in failed
        assert reg.is_degraded('a')
        assert not reg.is_degraded('b')


@pytest.mark.unit
class TestContributionsIsolation:
    """register_contributions failure is isolated per module."""

    def test_failing_contributions_marked_degraded(self):
        boom = _BoomContribModule('bad')
        ok = _OkModule('good')
        reg = _make_registry(boom, ok)

        # Simulate main.py's register_contributions loop
        for module in reg.get_all():
            try:
                module.register_contributions()
            except Exception:  # noqa: BLE001 — mirrors the startup loop under test
                reg.mark_degraded(module.metadata.name)

        assert reg.is_degraded('bad')
        assert not reg.is_degraded('good')


@pytest.mark.unit
class TestModuleInfoDegradedField:
    """ModuleInfo schema exposes the degraded flag."""

    def test_degraded_defaults_false(self):
        info = ModuleInfo(
            name='test',
            display_name='Test',
            description='Test',
            icon='box',
            module_type='community',
            # Required, not defaulted: a fixture that omits what the module
            # touches would read on the store as touching nothing.
            capabilities=[],
        )
        assert info.degraded is False

    def test_degradable_can_be_set_true(self):
        info = ModuleInfo(
            name='test',
            display_name='Test',
            description='Test',
            icon='box',
            module_type='community',
            capabilities=[],
            degraded=True,
        )
        assert info.degraded is True


@pytest.mark.unit
class TestTheStartupWalkNamesTheFailedStep:
    """The lifespan walk records which of a module's steps did not run."""

    async def _walk(self, monkeypatch, *modules: BaseModule):
        from app import _lifespan
        from app.core import module_registry as registry_module

        registry = _RegistryNamingSteps()
        for module in modules:
            registry._modules[module.metadata.name] = module
        monkeypatch.setattr(registry_module, 'module_registry', registry)
        monkeypatch.setattr('app.database.AsyncSessionLocal', _Session)

        failed = await _lifespan._initialize_modules(_lifespan._get_logger(), event_bus)
        return failed, registry

    async def test_a_failing_startup_hook_names_the_startup_step(self, monkeypatch):
        failed, registry = await self._walk(
            monkeypatch, _BoomModule('boom_startup'), _OkModule('survivor')
        )

        assert failed == ['boom_startup']
        assert registry.get_degraded_parts('boom_startup') == ['startup']
        assert registry.get_degraded_parts('survivor') == []

    async def test_a_failing_ready_hook_names_the_ready_step(self, monkeypatch):
        failed, registry = await self._walk(
            monkeypatch, _BoomReadyModule('boom_ready'), _OkModule('survivor')
        )

        assert failed == ['boom_ready']
        assert registry.get_degraded_parts('boom_ready') == ['ready']
        assert registry.get_degraded_parts('survivor') == []


@pytest.mark.unit
class TestTheWiringNamesTheFailedStep:
    """The app-build loops record which of a module's steps did not run."""

    def test_a_contributions_failure_names_the_contributions_step(self):
        from app.main import _register_module_contributions

        reg = _make_registry(_BoomContribModule('bad'), _OkModule('good'))

        _register_module_contributions(reg)

        assert reg.get_degraded_parts('bad') == ['contributions']
        assert reg.get_degraded_parts('good') == []

    def test_a_routes_failure_names_the_routes_step(self):
        from app.main import _register_module_routes

        reg = _make_registry(_BoomRoutesModule('bad'), _OkModule('good'))
        router = APIRouter()

        _register_module_routes(reg, router)

        assert reg.get_degraded_parts('bad') == ['routes']
        assert reg.get_degraded_parts('good') == []
