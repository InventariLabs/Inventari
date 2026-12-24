"""Facade over the recipe services: CRUD and availability with ingredient matching.

``_availability`` describes the availability statuses.
"""

from __future__ import annotations

from ._availability import (
    _check_ingredient_availability,
    _find_available_items,
    annotate_recipes_with_availability,
    build_stock_context,
    get_available_recipes,
    get_recipe_availability,
)
from ._crud import (
    bulk_delete_recipes,
    bulk_tag_recipes,
    create_recipe,
    delete_recipe,
    duplicate_recipe,
    get_recipe,
    list_recipes,
    update_recipe,
)
from ._helpers import set_recipe_image_url
from ._uom_helpers import _convert_qty_to_uom  # re-exported for tests

__all__ = [
    'create_recipe',
    'get_recipe',
    'list_recipes',
    'update_recipe',
    'delete_recipe',
    'duplicate_recipe',
    'bulk_delete_recipes',
    'bulk_tag_recipes',
    'get_recipe_availability',
    'build_stock_context',
    '_find_available_items',
    '_check_ingredient_availability',
    'get_available_recipes',
    'annotate_recipes_with_availability',
    'set_recipe_image_url',
    '_convert_qty_to_uom',
]
