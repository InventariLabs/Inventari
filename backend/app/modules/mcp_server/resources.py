"""The two read-only resources the module offers.

Resources answer context, not actions: the workspace overview and the location
tree are what an agent reads before choosing a tool. Both obey the same
permission a tool of theirs would: the overview is item data, the tree is
location data (``_catalogue.RESOURCE_PERMISSIONS``, which the server checks
before a read, and which also names their titles and descriptions).
"""

from __future__ import annotations

from mcp.server.mcpserver import MCPServer
from mcp_types import Annotations

from app.core.public_api import core_api

from ._db import request_session
from ._identity import current_identity
from ._location_tree import build_tree, list_all_locations
from ._screens import general_lists
from .schemas import LocationTreeResult


def register_resources(server: MCPServer) -> None:
    @server.resource(
        'inventari://org/overview',
        name='org-overview',
        mime_type='application/json',
        annotations=Annotations(audience=['assistant'], priority=0.8),
    )
    async def org_overview() -> dict:
        identity = current_identity()
        async with request_session() as db:
            overview = await core_api.queries.get_overview_async(
                db, identity.organization_id
            )
        return overview.model_dump(mode='json')

    @server.resource(
        'inventari://locations/tree',
        name='locations-tree',
        mime_type='application/json',
        annotations=Annotations(audience=['assistant'], priority=0.6),
    )
    async def locations_tree() -> dict:
        identity = current_identity()
        async with request_session() as db:
            screens = await general_lists(db, identity.organization_id)
            nodes = await list_all_locations(
                db, identity.organization_id, screens.hidden_tags
            )
        return LocationTreeResult(
            roots=build_tree(nodes), notice=screens.notice
        ).model_dump(mode='json')
