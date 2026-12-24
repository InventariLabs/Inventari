from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import join_location_path
from app.core.public_api import core_api


async def storage_exists(
    db: AsyncSession,
    organization_id: UUID | None,
    storage_location_id: UUID,
) -> bool:
    if organization_id is None:
        return False
    storage = await core_api.locations.get_async(
        db, organization_id, storage_location_id
    )
    return storage is not None


async def get_storage_tree(
    db: AsyncSession,
    organization_id: UUID | None,
    storage_location_id: UUID,
) -> tuple[list[UUID], list[UUID], dict[UUID, str]]:
    """Return (snapshot ids, family ids, {id: name path}) for a location.

    Snapshot ids are the location and its descendants: what a count covers.
    Family ids add the ancestors, for locks and open-count checks, so a count of
    a rack blocks one of its shelf and the other way round. A path reads from
    the top down (``"Rack A / Shelf 1"``) and stands in for ``shelf_location``
    on an item without one.

    Returns ``([], [], {})`` when the location does not exist.
    """
    if organization_id is None:
        return [], [], {}
    subtree, ancestors = await core_api.locations.subtree_and_ancestors_async(
        db, organization_id, storage_location_id
    )
    if not subtree:
        return [], [], {}
    by_id = {storage.id: storage for storage in [*subtree, *ancestors]}

    children: dict[UUID, list[UUID]] = {}
    for storage in subtree:
        if storage.parent_id is not None:
            children.setdefault(storage.parent_id, []).append(storage.id)

    snapshot_ids: list[UUID] = []
    stack = [storage_location_id]
    while stack:
        current = stack.pop()
        snapshot_ids.append(current)
        stack.extend(children.get(current, []))

    family_ids = [storage.id for storage in ancestors] + snapshot_ids

    paths: dict[UUID, str] = {}
    for location_id in snapshot_ids:
        chain: list[str] = []
        current_path: UUID | None = location_id
        while current_path is not None and current_path in by_id:
            chain.append(by_id[current_path].name)
            current_path = by_id[current_path].parent_id
        paths[location_id] = join_location_path(reversed(chain))

    return snapshot_ids, family_ids, paths
