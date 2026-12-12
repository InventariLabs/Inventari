"""The fields other modules keep on a recipe, a recipe line and a run.

A trade add-on has data of its own — the curing salt a recipe was worked out
with, the temperatures a smoking run logged. It lives in the record's
``meta_data`` under the add-on's name, like a module's fields on a warehouse
document, so production gains no table for each add-on and the module's data
travels with the record it describes.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Literal, cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ContractViolationError, EntityNotFoundError

from .models import BoMLine, MakerRecipe, ProductionOrder

#: What a module can keep its fields on: a recipe, one of its lines, a run.
DataKind = Literal['recipe', 'recipe_line', 'batch']

_MODELS: dict[str, type[MakerRecipe] | type[BoMLine] | type[ProductionOrder]] = {
    'recipe': MakerRecipe,
    'recipe_line': BoMLine,
    'batch': ProductionOrder,
}

_MODULE_NAME = re.compile(r'^[a-z][a-z0-9_]*$')


def _model_of(
    kind: str,
) -> type[MakerRecipe] | type[BoMLine] | type[ProductionOrder]:
    model = _MODELS.get(kind)
    if model is None:
        raise ContractViolationError(
            f'Unknown kind {kind!r}: use one of {sorted(_MODELS)}.'
        )
    return model


async def _locked_record(
    db: AsyncSession, organization_id: UUID, kind: str, record_id: UUID
) -> MakerRecipe | BoMLine | ProductionOrder:
    model = _model_of(kind)
    record = await db.scalar(
        select(model)
        .where(model.organization_id == organization_id, model.id == record_id)
        .with_for_update()
    )
    if record is None:
        raise EntityNotFoundError(f'maker_{kind}', str(record_id))
    return cast('MakerRecipe | BoMLine | ProductionOrder', record)


def _checked_name(module: str) -> str:
    if not _MODULE_NAME.match(module):
        raise ContractViolationError(
            f'Invalid module name {module!r}: lowercase letters, digits and _.'
        )
    return module


async def set_module_data_async(
    db: AsyncSession,
    organization_id: UUID,
    kind: str,
    record_id: UUID,
    module: str,
    values: Mapping[str, object],
) -> None:
    """Keep *module*'s fields on the record, replacing what it kept before.

    Other modules' keys stay as they are; empty *values* remove the module's
    key. Flushes; the caller's transaction commits.
    """
    name = _checked_name(module)
    record = await _locked_record(db, organization_id, kind, record_id)
    kept = dict(record.meta_data or {})
    if values:
        kept[name] = dict(values)
    else:
        kept.pop(name, None)
    # A new dict: an in-place edit of the loaded one is not seen as a change.
    record.meta_data = kept
    await db.flush()


async def get_module_data_async(
    db: AsyncSession,
    organization_id: UUID,
    kind: str,
    record_id: UUID,
    module: str,
) -> dict[str, object]:
    """What *module* kept on the record; empty when it kept nothing."""
    name = _checked_name(module)
    model = _model_of(kind)
    kept = await db.scalar(
        select(model.meta_data).where(
            model.organization_id == organization_id, model.id == record_id
        )
    )
    if kept is None:
        raise EntityNotFoundError(f'maker_{kind}', str(record_id))
    return dict(kept.get(name) or {})
