"""Put what one or more recipes still need onto a shopping list.

One code path serves both callers — the single-recipe button on a recipe
screen and the multi-recipe picker on a shopping list. Both answer the same
question ("what do I still have to buy for this?"), so both run the same
stock check, the same merge and the same replacement rule for what is already
listed.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from decimal import Decimal, InvalidOperation
from typing import TYPE_CHECKING, Literal
from uuid import UUID

from app.core.contracts import ShoppingListItemCreateDTO, ShoppingListItemDTO, UomDTO
from app.core.exceptions import NotFoundException, ServiceRejectionError
from app.core.public_api import core_api
from app.modules.shopping_lists.shopping_lists_api import shopping_lists_api

from ._availability import build_stock_context, resolve_template
from ._constants import localized
from ._helpers import _round_shopping_qty
from ._shopping_overlap import lines_listed_elsewhere
from ._shopping_rule import (
    GoodsKey,
    goods_key,
    in_unit,
    load_exclusions,
    quantity_to_buy,
)
from ._types import WantedLine
from .schemas import AddToShoppingListResponse
from .services import get_recipe, get_recipe_availability

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.i18n import Language

# Shopping-list item notes per request language. Server-generated content
# must not be hardcoded English — see protocol_service pattern. The composed
# sentence is the fallback for a reader without the structured part
# (``note_data['for_recipe']``), which the list renders in its own language.
_SHOPPING_NOTE_LABELS: dict[str, str] = {
    'en': 'For recipe: {name}',
    'pl': 'Do przepisu: {name}',
    'de': 'Für Rezept: {name}',
    'fr': 'Pour la recette : {name}',
    'es': 'Para la receta: {name}',
    'pt': 'Para a receita: {name}',
}

# The name of the list the recipe screen makes when the organization has
# none. It is a shopping list, and is named as one: the list is the destination
# of every recipe's missing goods, so it is not called after the first recipe.
_DEFAULT_LIST_NAME_LABELS: dict[str, str] = {
    'en': 'Shopping list',
    'pl': 'Lista zakupów',
    'de': 'Einkaufsliste',
    'fr': 'Liste de courses',
    'es': 'Lista de la compra',
    'pt': 'Lista de compras',
}


async def collect_shopping_items(
    db: AsyncSession,
    org_id: UUID,
    recipe_ids: list[UUID],
    servings: int | Decimal | None,
    scale: Decimal | None,
    lang: Language,
) -> tuple[dict[GoodsKey, WantedLine], list[str]]:
    """Aggregate what the given recipes need, keyed by the goods (``goods_key``).

    Returns the merged lines and the recipe names they came from — two
    recipes wanting flour buy flour once. Each line keeps what every recipe
    asks for (``by_recipe``, the requirement before the shelf), what the
    shelf holds of it (``available``) and the shortfall of the two
    (``quantity``), the same arithmetic the meal plan applies: the
    requirements are summed first and the shelf is subtracted once. Each
    recipe is not netted against the whole shelf on its own: shortfalls added
    that way would let 250 g of flour cover Bread's 200 g and Cake's 300 g
    alike, and the list would ask for 50 g where 250 g are short.

    A line whose measure cannot be put on one scale with the shelf's is not
    here at all: it is not known to be short.

    A line the shelf covers stays in the answer with a zero shortfall: a
    list already carrying other recipes' need for the goods may still be
    short of it. Lines the organization marked "Always at home" are left
    out, by product or by name, as the meal plan already did.

    Recipes asking the same goods in two units of one measure -- 200 g and
    0.3 kg of flour -- form one line, in the unit of the first recipe that
    asked: each need and each shelf reading is restated in it, so the shelf
    is netted once against 500 g rather than once per unit.
    """
    merged: dict[GoodsKey, WantedLine] = {}
    shelves: dict[GoodsKey, dict[UUID, Decimal]] = {}
    recipe_names: list[str] = []
    exclusions = await load_exclusions(db, org_id)
    recipes = []
    for recipe_id in recipe_ids:
        recipe = await get_recipe(db, recipe_id, org_id)
        if not recipe:
            raise NotFoundException('recipe', lang)
        recipes.append(recipe)
    # One reading of the shelf for every recipe, so the goods two recipes
    # share are found on the same product and counted once.
    stock = await build_stock_context(
        db, [ing for recipe in recipes for ing in recipe.ingredients], org_id
    )

    for recipe in recipes:
        recipe_names.append(recipe.name)
        effective_servings = servings or recipe.servings
        if scale is not None:
            # A stated multiplier wins over a serving count, and multiplied
            # out it can be fractional — the availability math carries it
            # exactly.
            effective_servings = Decimal(recipe.servings) * scale
        avail = await get_recipe_availability(
            db, recipe, org_id, effective_servings, context=stock
        )

        ingredients = {ing.id: ing for ing in recipe.ingredients}
        for ing in avail.ingredients:
            source = ingredients[ing.ingredient_id]
            if exclusions.excludes(ing.name, source.template_id):
                continue
            # Goods are on the shelf but the two measures do not meet (200 g
            # asked, 2 pieces held, nothing says what a piece weighs): neither
            # a shortage nor cover is known, and buying the whole requirement
            # sends the cook for goods they have. The card names the line and
            # what would settle it.
            if ing.status == 'incomparable':
                continue
            key = goods_key(ing.name, ing.required_uom_id, stock.uoms_by_id)
            line = merged.setdefault(
                key,
                {
                    'name': ing.name,
                    'uom_id': ing.required_uom_id,
                    'by_recipe': {},
                    'available': Decimal(0),
                    'quantity': Decimal(0),
                },
            )
            by_recipe = line['by_recipe']
            need = in_unit(
                Decimal(str(ing.required_quantity)),
                ing.required_uom_id,
                line['uom_id'],
                stock.uoms_by_id,
            )
            by_recipe[recipe.name] = by_recipe.get(recipe.name, Decimal(0)) + need
            # The shelf is the product the reading came from: the same
            # product read for a second recipe is the same goods, not more
            # of them. Goods found by the ingredient's name cover it as
            # linked ones do, the way the meal plan deducts them.
            product = resolve_template(source, stock)
            if product is not None:
                shelves.setdefault(key, {})[product.id] = in_unit(
                    Decimal(str(ing.available_quantity or 0)),
                    ing.required_uom_id,
                    line['uom_id'],
                    stock.uoms_by_id,
                )

    for key, line in merged.items():
        line['available'] = sum(shelves.get(key, {}).values(), Decimal(0))
        line['quantity'] = _shortfall(line['by_recipe'].values(), line['available'])
    return merged, recipe_names


def _shortfall(needs: Iterable[Decimal], available: Decimal) -> Decimal:
    """What *needs* summed lack once *available* is spent on them, never below 0."""
    total = sum(needs, Decimal(0))
    return quantity_to_buy(total, available, comparable=True) or Decimal(0)


def _recipe_note(recipes: list[str], lang: Language) -> str:
    return localized(_SHOPPING_NOTE_LABELS, lang, name=', '.join(recipes))


def _recipe_note_data(needs: dict[str, Decimal]) -> dict[str, object]:
    # ``for_recipe`` is what the list renders; ``for_recipes`` keeps the
    # names apart and ``needs`` what each recipe asked for, before the shelf,
    # so a later press knows what the line already covers.
    recipes = list(needs)
    return {
        'for_recipe': ', '.join(recipes),
        'for_recipes': recipes,
        'needs': {name: str(need) for name, need in needs.items()},
    }


def _recipes_of(line: ShoppingListItemDTO) -> list[str]:
    data = line.note_data or {}
    named = data.get('for_recipes')
    if isinstance(named, list):
        return [str(name) for name in named]
    single = data.get('for_recipe')
    return [single] if isinstance(single, str) else []


def _needs_of(line: ShoppingListItemDTO) -> dict[str, Decimal] | None:
    """What each recipe asked of *line*, or None for a line that never said.

    A line written before the needs were kept names its recipes only.
    """
    needs = (line.note_data or {}).get('needs')
    if not isinstance(needs, dict):
        return None
    recorded: dict[str, Decimal] = {}
    for name, need in needs.items():
        try:
            recorded[str(name)] = Decimal(str(need))
        except InvalidOperation:
            continue
    return recorded


def _open_recipe_line(
    lines: list[ShoppingListItemDTO],
) -> ShoppingListItemDTO | None:
    """The line a press updates in place: a recipe's, not bought, with its needs."""
    return next(
        (
            line
            for line in lines
            if line.source == 'recipe'
            and not line.is_purchased
            and _needs_of(line) is not None
        ),
        None,
    )


def _in_the_lines_unit(
    wanted: WantedLine,
    lines: list[ShoppingListItemDTO],
    uoms_by_id: Mapping[UUID, UomDTO],
) -> WantedLine:
    """*wanted*, restated in the unit of the line a press would update.

    The goods may already stand on the list in another unit of their measure
    -- 0.3 kg of flour when this press asks 200 g. That line keeps its unit,
    and the needs it records stay in that unit with it.
    """
    open_line = _open_recipe_line(lines)
    if open_line is None or open_line.uom_id == wanted['uom_id']:
        return wanted

    def restated(qty: Decimal) -> Decimal:
        return in_unit(qty, wanted['uom_id'], open_line.uom_id, uoms_by_id)

    return {
        **wanted,
        'uom_id': open_line.uom_id,
        'by_recipe': {
            name: restated(need) for name, need in wanted['by_recipe'].items()
        },
        'available': restated(wanted['available']),
        'quantity': restated(wanted['quantity']),
    }


async def _reconcile_open_line(
    db: AsyncSession,
    org_id: UUID,
    list_id: UUID,
    wanted: WantedLine,
    uom: UomDTO | None,
    lines: list[ShoppingListItemDTO],
    open_line: ShoppingListItemDTO,
    target: Decimal,
    pressed: dict[str, Decimal],
    grown: dict[str, Decimal],
    lang: Language,
    uoms_by_id: Mapping[UUID, UomDTO],
) -> tuple[
    Literal['changed', 'removed', 'listed'],
    ShoppingListItemCreateDTO | None,
]:
    """Set an open recipe line to what its recipes need now, or drop it."""

    def restated(qty: Decimal, line: ShoppingListItemDTO) -> Decimal:
        return in_unit(qty, line.uom_id, wanted['uom_id'], uoms_by_id)

    old_needs = {
        name: restated(need, open_line)
        for name, need in (_needs_of(open_line) or {}).items()
    }
    # JSONB folds the key order of ``needs``; the reader-facing order lives in
    # ``for_recipes``, so rebuild from it to keep a no-op a no-op.
    recipe_order = [name for name in _recipes_of(open_line) if name in old_needs]
    recipe_order += [name for name in old_needs if name not in recipe_order]
    new_needs = {name: old_needs[name] for name in recipe_order}
    for name, need in pressed.items():
        if name in new_needs or name in grown:
            new_needs[name] = need
    other_listed = sum(
        (restated(line.quantity, line) for line in lines if line.id != open_line.id),
        Decimal(0),
    )
    desired = _round_shopping_qty(target - other_listed, uom)
    if desired <= 0:
        removed = await shopping_lists_api.delete_open_item_async(
            db, list_id, open_line.id, org_id
        )
        return ('removed' if removed else 'listed'), None
    new_note_data = {**(open_line.note_data or {}), **_recipe_note_data(new_needs)}
    # The note sentence is not compared: it follows the sender's language.
    if desired == open_line.quantity and new_note_data == (open_line.note_data or {}):
        return 'listed', None
    new_notes = _recipe_note(list(new_needs), lang)
    changed = await shopping_lists_api.set_item_quantity_async(
        db,
        list_id,
        open_line.id,
        desired,
        org_id,
        notes=new_notes,
        note_data=new_note_data,
    )
    if not changed:
        return 'listed', None
    return 'changed', ShoppingListItemCreateDTO(
        name=wanted['name'],
        quantity=desired,
        uom_id=wanted['uom_id'],
        notes=new_notes,
        note_data=new_note_data,
        source='recipe',
    )


async def _put_on_list(
    db: AsyncSession,
    org_id: UUID,
    list_id: UUID,
    wanted: WantedLine,
    uom: UomDTO | None,
    lines: list[ShoppingListItemDTO],
    lang: Language,
    uoms_by_id: Mapping[UUID, UomDTO],
) -> tuple[
    Literal['new', 'changed', 'removed', 'listed', 'none'],
    ShoppingListItemCreateDTO | None,
]:
    """Decide what one *wanted* line does to the *lines* the list has for it.

    ``new``: write the returned line. ``changed``: an open recipe line was set
    to the quantity and needs it stands for now, and the returned line says
    what it asks for. ``removed``: an open recipe line was dropped because the
    shelf or the other lines cover its need. ``listed``: the list already asks
    for what is needed. ``none``: the shelf covers it and no line stands for
    it.

    The list asks for what its recipes need in total, less the shelf, and
    every line it has for the goods counts towards that — bought ones and
    ones typed by hand too. A line a recipe wrote records each recipe's need
    (``needs``), so a press replaces the pressed recipes' recorded needs with
    what they need now, keeps the recipes it did not press, and sets the open
    recipe line to what is short. When the need shrinks or the shelf covers
    it, the open line is lowered, or dropped when nothing is short any more. A
    recipe pressed again at the same need stays a no-op.

    A line written before the needs were kept names its recipes only: they
    stay covered at whatever they need, as they were, and its quantity
    stands for their need.

    The lines may be in another unit of the goods' measure; every quantity
    they carry is restated in *wanted*'s unit before it is weighed.
    """

    def restated(qty: Decimal, line: ShoppingListItemDTO) -> Decimal:
        return in_unit(qty, line.uom_id, wanted['uom_id'], uoms_by_id)

    recipe_lines = [line for line in lines if line.source == 'recipe']
    open_line = _open_recipe_line(lines)
    recorded: dict[str, Decimal] = {}
    unrecorded: set[str] = set()
    unrecorded_need = Decimal(0)
    for line in recipe_lines:
        line_needs = _needs_of(line)
        if line_needs is None:
            unrecorded.update(_recipes_of(line))
            unrecorded_need += restated(line.quantity, line)
            continue
        for name, need in line_needs.items():
            recorded[name] = max(recorded.get(name, Decimal(0)), restated(need, line))
    if open_line is not None:
        # The open line carries the current need; an older bought line for the
        # same recipe holds what was bought then, not what it asks now.
        for name, need in (_needs_of(open_line) or {}).items():
            recorded[name] = restated(need, open_line)
    old_recorded = dict(recorded)
    pressed = {
        name: need
        for name, need in wanted['by_recipe'].items()
        if name not in unrecorded
    }
    for name, need in pressed.items():
        recorded[name] = need
    grown = {
        name: need
        for name, need in pressed.items()
        if need > old_recorded.get(name, Decimal(0))
    }
    target = _round_shopping_qty(
        _shortfall([*recorded.values(), unrecorded_need], wanted['available']),
        uom,
    )
    if open_line is not None and pressed:
        return await _reconcile_open_line(
            db,
            org_id,
            list_id,
            wanted,
            uom,
            lines,
            open_line,
            target,
            pressed,
            grown,
            lang,
            uoms_by_id,
        )
    if target <= 0:
        return 'none', None
    listed = sum((restated(line.quantity, line) for line in lines), Decimal(0))
    shortfall = _round_shopping_qty(target - listed, uom)
    if not pressed or shortfall <= 0:
        return 'listed', None
    # The line is for the recipes whose need grew; a shelf that emptied
    # under an unchanged need is the pressed recipes' shortfall.
    added = {
        name: max(old_recorded.get(name, Decimal(0)), need)
        for name, need in (grown or pressed).items()
    }
    item = ShoppingListItemCreateDTO(
        name=wanted['name'],
        quantity=shortfall,
        uom_id=wanted['uom_id'],
        notes=_recipe_note(list(added), lang),
        note_data=_recipe_note_data(added),
        source='recipe',
    )
    return 'new', item


async def add_recipes_to_shopping_list(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    recipe_ids: list[UUID],
    *,
    servings: int | Decimal | None,
    scale: Decimal | None = None,
    shopping_list_id: UUID | None,
    lang: Language,
    list_name: str | None = None,
) -> AddToShoppingListResponse:
    """Add the recipes' outstanding ingredients to a list, creating one if needed."""
    merged, _recipe_names = await collect_shopping_items(
        db, org_id, recipe_ids, servings, scale, lang
    )

    if not shopping_list_id and not any(
        line['quantity'] > 0 for line in merged.values()
    ):
        raise ServiceRejectionError('no_missing_ingredients')

    existing_items: list[ShoppingListItemDTO] = []
    if shopping_list_id:
        shopping_list = await shopping_lists_api.get_shopping_list_async(
            db, shopping_list_id, org_id
        )
        if shopping_list is None:
            raise NotFoundException('shopping_list')
        list_id = shopping_list.id
        existing_items = await shopping_lists_api.get_list_items_async(
            db, list_id, org_id
        )
    else:
        shopping_list = await shopping_lists_api.create_shopping_list_async(
            db,
            org_id=org_id,
            created_by=user_id,
            name=list_name or localized(_DEFAULT_LIST_NAME_LABELS, lang),
            lang=lang,
        )
        list_id = shopping_list.id

    # The rounding reads the unit's own step, so the unit has to be
    # resolved before a line is rounded — once for the whole page, the way
    # the meal-plan path builds its map: a loop of get_async made the query
    # count grow with the number of merged lines (a recipe may name a
    # hundred ingredients).
    uoms_by_id = {
        uom.id: uom for uom in await core_api.uoms.list_for_org_async(db, org_id)
    }
    lines_by_key: dict[GoodsKey, list[ShoppingListItemDTO]] = {}
    for existing in existing_items:
        lines_by_key.setdefault(
            goods_key(existing.name, existing.uom_id, uoms_by_id), []
        ).append(existing)
    new_items: list[ShoppingListItemCreateDTO] = []
    changed_items: list[ShoppingListItemCreateDTO] = []
    # What is missing but already on the list: a second press added
    # nothing and said "Added 0 items", which reads as "nothing was
    # missing" or "it failed" — the count lets the screen say which.
    already_listed = 0
    removed_count = 0
    for key, merged_line in merged.items():
        lines = lines_by_key.get(key, [])
        wanted = _in_the_lines_unit(merged_line, lines, uoms_by_id)
        uom = uoms_by_id.get(wanted['uom_id']) if wanted['uom_id'] else None
        # A line that rounds to the unit's zero says "buy nothing" — there
        # is nothing to buy (``none``). Skipping it keeps one unmeasurable
        # ingredient from failing the whole recipe's list.
        outcome, placed = await _put_on_list(
            db, org_id, list_id, wanted, uom, lines, lang, uoms_by_id
        )
        if outcome == 'new' and placed is not None:
            new_items.append(placed)
        elif outcome == 'changed' and placed is not None:
            changed_items.append(placed)
        elif outcome == 'removed':
            removed_count += 1
        elif outcome == 'listed':
            already_listed += 1
    added_items = await shopping_lists_api.add_items_async(
        db, list_id, new_items, org_id
    )
    return AddToShoppingListResponse(
        shopping_list_id=list_id,
        added_count=len(added_items),
        changed_count=len(changed_items),
        raised_count=len(changed_items),
        removed_count=removed_count,
        already_listed_count=already_listed,
        on_other_lists=await lines_listed_elsewhere(
            db,
            org_id,
            [*new_items, *changed_items],
            list_id=list_id,
            uoms_by_id=uoms_by_id,
        ),
        list_name=shopping_list.name,
    )
