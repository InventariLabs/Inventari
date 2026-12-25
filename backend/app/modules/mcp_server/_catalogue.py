"""What the server offers one caller: which tools and resources, in which words.

A client reads the catalogue once and plans from it, so the catalogue names
only what the calling key may use, in the language the request asked for. The
permission each entry needs is stated here and nowhere else: the listing hides
by it and the call refuses by it, so the two cannot disagree. A tool or a
resource missing from these maps breaks the listing for everybody, which is how
a new one is noticed before it ships.

The texts are the module's own catalogs (``i18n/<lang>.json``), keyed by the
tool, its arguments and the resource.
"""

from __future__ import annotations

import copy
from typing import Any

from mcp_types import Resource as MCPResource
from mcp_types import Tool as MCPTool

from app.core.module_sdk import get_current_lang, get_module_error_message

from ._identity import MODULE_NAME, is_assistant, may

TOOL_PERMISSIONS: dict[str, str] = {
    'search_items': 'items:read',
    'get_item': 'items:read',
    'list_locations': 'locations:read',
    'get_location_tree': 'locations:read',
    'get_stock_levels': 'items:read',
    'list_lots': 'items:read',
    'get_expiring_soon': 'items:read',
    'create_item': 'items:write',
    'correct_stock': 'items:write',
    'prepare_receipt': 'warehouse:write',
    'get_receipt_status': 'warehouse:read',
}

#: The tools that change stock at the call. A person's key has them; an
#: assistant prepares a document instead and a person approves it.
CHANGE_STOCK_AT_ONCE = frozenset({'create_item', 'correct_stock'})

RESOURCE_PERMISSIONS: dict[str, str] = {
    'inventari://org/overview': 'items:read',
    'inventari://locations/tree': 'locations:read',
}


def _text(key: str) -> str:
    return get_module_error_message(MODULE_NAME, key, get_current_lang())


def _is_offered(tool: str) -> bool:
    if is_assistant() and tool in CHANGE_STOCK_AT_ONCE:
        return False
    return may(TOOL_PERMISSIONS[tool])


def offered_tools(tools: list[MCPTool]) -> list[MCPTool]:
    """The tools the caller may use, described in the caller's language."""
    offered = []
    for tool in tools:
        if not _is_offered(tool.name):
            continue
        prefix = f'tool_{tool.name}'
        # The SDK hands out the one schema it registered; the words of this
        # request go into a copy.
        schema: dict[str, Any] = copy.deepcopy(tool.input_schema)
        described = [schema, *schema.get('$defs', {}).values()]
        for part in described:
            for argument, declared in part.get('properties', {}).items():
                declared['description'] = _text(f'{prefix}_arg_{argument}')
        offered.append(
            tool.model_copy(
                update={
                    'title': _text(f'{prefix}_title'),
                    'description': _text(f'{prefix}_description'),
                    'input_schema': schema,
                }
            )
        )
    return offered


def offered_resources(resources: list[MCPResource]) -> list[MCPResource]:
    """The resources the caller may read, described in the caller's language."""
    offered = []
    for resource in resources:
        if not may(RESOURCE_PERMISSIONS[str(resource.uri)]):
            continue
        prefix = f'resource_{resource.name.replace("-", "_")}'
        offered.append(
            resource.model_copy(
                update={
                    'title': _text(f'{prefix}_title'),
                    'description': _text(f'{prefix}_description'),
                }
            )
        )
    return offered


def instructions() -> str:
    """How to use the server, naming no tool the caller's key cannot call."""
    needed = dict.fromkeys(
        permission for tool, permission in TOOL_PERMISSIONS.items() if _is_offered(tool)
    )
    parts = ['instructions'] + [
        f'instructions_{permission.replace(":", "_")}' for permission in needed
    ]
    return ' '.join(_text(part) for part in parts)
