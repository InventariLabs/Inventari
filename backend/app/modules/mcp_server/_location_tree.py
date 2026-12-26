"""The location hierarchy shared by the tree tool and the tree resource.

The read and the nesting live here once, so the two cannot answer different trees.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

from .schemas import LocationNode

#: The CoreAPI page size; the reader pages until the source runs out.
_PAGE = 500


async def list_all_locations(
    db: AsyncSession, organization_id: UUID, hidden_tags: set[str] | None
) -> list[LocationNode]:
    """Every place the places screen shows, past the CoreAPI's page cap.

    Real places only, without the virtual counterparts, and without those *hidden_tags*
    keeps off the general lists. A tree built from one page would miss what sorted after
    it and still read as the whole one.
    """
    nodes: list[LocationNode] = []
    offset = 0
    while True:
        rows = await core_api.locations.list_async(
            db,
            organization_id,
            usage='internal',
            limit=_PAGE,
            offset=offset,
            hidden_tags=hidden_tags,
        )
        nodes.extend(LocationNode.from_dto(row) for row in rows)
        if len(rows) < _PAGE:
            return nodes
        offset += _PAGE


def build_tree(nodes: list[LocationNode]) -> list[LocationNode]:
    """Turn a flat, name-ordered location list into roots with subtrees.

    A location whose parent is not in the list (an archived ancestor, or a subtree read
    that starts below it) is a root: dropping it would silently make the tree smaller.
    """
    by_id = {node.id: node for node in nodes}
    roots: list[LocationNode] = []
    for node in nodes:
        parent = by_id.get(node.parent_id) if node.parent_id is not None else None
        if parent is None or parent is node:
            roots.append(node)
        else:
            parent.children.append(node)
    return roots
