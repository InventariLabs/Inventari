"""The sibling-name rule: a place's name is taken once per level.

Read here and by every writer that inserts or renames a place (the storage
service, organization seeds, module declarations). The unique indexes settle
two writers that both read a free name, under a savepoint.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db_utils import hit_constraint
from app.core.exceptions import (
    CodedConflictError,
)
from app.models.storage_location import StorageLocation

__all__ = [
    'check_name_unique_async',
    'flush_under_the_name_rule',
    'free_to_take_async',
    'name_rule_held_by_the_database',
    'name_taken',
    'sibling_with_name_async',
]

#: The unique indexes behind the rule: under a parent, and the top level.
_NAME_INDEXES = (
    'uq_storage_locations_org_parent_name',
    'uq_storage_locations_org_root_name',
)


def name_taken(name: str) -> CodedConflictError:
    """The 409 a taken sibling name answers, naming the name."""
    return CodedConflictError(
        'storage_name_collision', code='STORAGE_CONFLICT', name=name
    )


async def sibling_with_name_async(
    db: AsyncSession,
    organization_id: UUID | None,
    name: str,
    parent_id: UUID | None = None,
    exclude_id: UUID | None = None,
) -> StorageLocation | None:
    """The row that already holds *name* beside the place being written."""
    query = select(StorageLocation).where(
        StorageLocation.organization_id == organization_id,
        StorageLocation.name == name,
        StorageLocation.parent_id == parent_id,
    )
    if exclude_id is not None:
        query = query.where(StorageLocation.id != exclude_id)
    return (await db.scalars(query)).first()


async def check_name_unique_async(
    db: AsyncSession,
    organization_id: UUID | None,
    name: str,
    parent_id: UUID | None = None,
    exclude_id: UUID | None = None,
) -> None:
    """Raise a 409 refusal if a sibling with the same name already exists.

    Typed here, so every caller answers one error and a client need not read
    the sentence to tell it from a bad name.
    """
    if await sibling_with_name_async(
        db, organization_id, name, parent_id=parent_id, exclude_id=exclude_id
    ):
        raise name_taken(name)


async def free_to_take_async(
    db: AsyncSession, place: StorageLocation, name: str
) -> bool:
    """Whether *place* can be renamed to *name* on the level it stands on.

    For a rename nobody asked for (a seeded row joining the reader's language):
    on no, the row keeps its name and the operation goes on.
    """
    holder = await sibling_with_name_async(
        db,
        place.organization_id,
        name,
        parent_id=place.parent_id,
        exclude_id=place.id,
    )
    return holder is None


@asynccontextmanager
async def name_rule_held_by_the_database(
    db: AsyncSession, name: str
) -> AsyncIterator[None]:
    """Answer a sibling-name index violation the way the read answers it.

    Two requests can both read a free name; the second insert then meets the
    index and gets the same 409, not a 500. The savepoint keeps the caller's
    transaction usable. Other integrity errors are re-raised.
    """
    try:
        async with db.begin_nested():
            yield
    except IntegrityError as exc:
        if hit_constraint(exc, *_NAME_INDEXES):
            raise name_taken(name) from exc
        raise


async def flush_under_the_name_rule(db: AsyncSession, name: str) -> None:
    async with name_rule_held_by_the_database(db, name):
        await db.flush()
