"""The over-receipt ceiling reads 0 as no surplus and empty as no ceiling.

The two settings sit side by side with the same unit, so 0 in both has to
say "none": a ceiling of 0 stops every surplus, the same way a tolerance of
0 lets no surplus through without the permission. No ceiling is the empty
value. A blob saved when 0 still meant no ceiling is migrated once, so an
organization that never set one keeps receiving as it did.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import cast
from uuid import UUID, uuid4

import pytest

from app.core.context import ModuleContext
from app.modules.warehouse import module as warehouse_module
from app.modules.warehouse._over_receipt import migrate_ceiling_setting

KEY = 'over_receipt_ceiling_percent'


def _ceiling_field() -> dict[str, object]:
    schema = warehouse_module.get_settings_schema()
    assert schema is not None
    properties = schema['properties']
    assert isinstance(properties, dict)
    field = properties[KEY]
    assert isinstance(field, dict)
    return field


def test_the_schema_offers_the_empty_ceiling_and_reads_zero_as_none() -> None:
    field = _ceiling_field()
    description = field['description']
    assert isinstance(description, str)
    assert field['default'] is None
    assert field['nullable'] is True
    assert field['minimum'] == 0
    assert description.startswith('How far past the expected quantity')
    assert '0 means no surplus at all' in description
    assert 'empty for no ceiling' in description
    assert warehouse_module.get_default_settings()[KEY] is None


def test_an_old_zero_becomes_the_empty_ceiling() -> None:
    assert migrate_ceiling_setting(uuid4(), 1, {KEY: 0}) == {KEY: None}
    assert migrate_ceiling_setting(uuid4(), 0, {KEY: 0, 'other': 1}) == {
        KEY: None,
        'other': 1,
    }


def test_a_ceiling_already_meant_as_a_limit_is_left_alone() -> None:
    assert migrate_ceiling_setting(uuid4(), 1, {KEY: 50}) is None
    assert migrate_ceiling_setting(uuid4(), 1, {}) is None


def test_a_blob_of_the_new_shape_keeps_its_zero() -> None:
    assert migrate_ceiling_setting(uuid4(), 2, {KEY: 0}) is None


class _RecordingContext:
    """The upgrade context's one call this hook makes, recorded."""

    def __init__(self) -> None:
        self.module_name: str | None = None
        self.migrated: object = None
        self.untouched: object = None

    async def migrate_settings(
        self,
        module_name: str,
        migrate: Callable[[UUID, int, dict[str, object]], dict[str, object] | None],
    ) -> None:
        self.module_name = module_name
        self.migrated = migrate(UUID(int=1), 1, {KEY: 0})
        self.untouched = migrate(UUID(int=2), 2, {KEY: 0})


@pytest.mark.asyncio
async def test_the_module_runs_the_pass_over_its_own_settings() -> None:
    context = _RecordingContext()

    await warehouse_module.on_upgrade_async('0.9.0', cast(ModuleContext, context))

    assert context.module_name == 'warehouse'
    assert context.migrated == {KEY: None}
    assert context.untouched is None
