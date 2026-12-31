"""Recipe ingredient availability computation.

Status semantics:

- 'available': the ingredient's own template, and enough of it
- 'available_approx': resolved from the ingredient's name, and enough of it
- 'incomparable': on the shelf, but the two measures cannot meet
- 'insufficient': on the shelf, but less than the recipe asks for
- 'missing': nothing fit to cook with (stock past its date is shown, flagged, and
  counts for nothing)
- 'unknown': the ingredient names nothing that can be looked up

Everything is resolved on read: a resolution frozen when the recipe is saved would
hide every product added to the catalogue afterwards.

The reads are batched into a :class:`StockContext`, the same few queries for one
recipe or two hundred.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from datetime import date
from decimal import Decimal
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemDTO, ProductTemplateDTO, UomDTO
from app.core.public_api import core_api
from app.core.uom_resolver import canonical_unit_symbol
from app.i18n.service import get_current_lang

from ._crud import list_recipes
from ._helpers import _item_to_schema, _location_name, _uom_symbol
from ._ingredient_matching import (
    IngredientMatch,
    match_templates,
    matching_key,
    narrowing_fragment,
)
from ._picking_fefo import fefo_days_left, fefo_order, is_past
from ._substitutes import Substitutes, load_substitutes
from ._uom_helpers import convert_line_qty_for_template, original_unit_symbol
from .models import Recipe, RecipeIngredient
from .schemas import (
    ChosenSubstitute,
    IngredientAvailability,
    RecipeAvailability,
    RecipeList,
    SubstituteSchema,
)
from .unit_conversion_service import (
    MetricConversion,
    conversion_for_line,
    index_conversions,
    list_conversions,
)

if TYPE_CHECKING:
    from ._shopping_rule import ShoppingExclusions


#: Units whose amount depends on the ingredient, so only its row in the conversion
#: table puts them on the shelf's scale. A cup of water converts by volume, but a cup
#: of flour does not, so cup is here too.
HOUSEHOLD_UNIT_SYMBOLS: frozenset[str] = frozenset(
    {'cup', 'tbsp', 'tsp', 'pinch', 'clove', 'cube', 'sheet'}
)


@dataclass(frozen=True)
class StockContext:
    """Everything the availability rules need, loaded once per request."""

    items_by_template: dict[UUID, list[ItemDTO]]
    candidates_by_key: dict[str, list[IngredientMatch]]
    templates_by_id: dict[UUID, ProductTemplateDTO]
    uoms_by_id: dict[UUID, UomDTO]
    #: The organization's day, which decides what is past its date.
    today: date
    #: Places that stand at a partner. Their goods are the organization's, but a
    #: cook's draw passes them over, so ``items_by_template`` leaves them out.
    at_partner: frozenset[UUID] = frozenset()
    #: The conversion table by (folded ingredient name, unit symbol), loaded only when
    #: a line asks in a household measure.
    conversions: dict[tuple[str, str], MetricConversion] = field(default_factory=dict)
    #: Finds the DTO of a conversion row's metric unit.
    uoms_by_symbol: dict[str, UomDTO] = field(default_factory=dict)
    #: What may stand in for a line, and what was chosen to.
    substitutes: Substitutes = field(default_factory=Substitutes)

    def conversion_for(
        self, ingredient_name: str, uom: Any | None
    ) -> MetricConversion | None:
        """The ingredient's row for *uom*, or None when the table has none.

        The name is folded as the index is, so a catalogue's "Mąka (pszenna)" answers
        a cook's "Mąka pszenna".
        """
        if uom is None:
            return None
        return conversion_for_line(self.conversions, ingredient_name, uom.symbol)

    def for_lines(self, ingredients: list[RecipeIngredient]) -> StockContext:
        """This context as one built for *ingredients* alone would answer.

        A shared context holds the conversion table as soon as one recipe asks in a
        household measure; the others must not start reading it because of their
        neighbour.
        """
        if _asks_household_measure(ingredients, self.uoms_by_id):
            return self
        return replace(self, conversions={})


async def build_stock_context(
    db: AsyncSession,
    ingredients: list[RecipeIngredient],
    organization_id: UUID,
) -> StockContext:
    """Resolve every ingredient to catalogue candidates and load their stock.

    The number of queries does not grow with the ingredients. Items at a partner's
    place are left out, because a cook's draw passes it over. The templates carry the
    pack size, without which grams cannot be weighed against stock counted in pieces.
    """
    keys = {key for ing in ingredients if (key := matching_key(ing))}
    candidates_by_key = await _match_keys_to_catalog(db, keys, organization_id)

    template_ids = {ing.template_id for ing in ingredients if ing.template_id}
    for matches in candidates_by_key.values():
        template_ids.update(match.template_id for match in matches)
    substitutes = await load_substitutes(db, organization_id, ingredients)
    template_ids.update(substitutes.products(ingredients))

    # Read before the early return: without the units a requirement rounds to the
    # column scale, and an empty pantry would ask for 0.334 of an egg.
    #
    # The map holds the caller's units and the system's only, on purpose. An
    # ingredient naming another organization's unit rounds on the column scale;
    # reading that row would answer a cross-tenant reference with a unit this
    # organization cannot see. Such a reference is refused on write.
    uoms = await core_api.uoms.list_for_org_async(db, organization_id)
    uoms_by_id = {uom.id: uom for uom in uoms}
    uoms_by_symbol = {uom.symbol: uom for uom in uoms}
    today = await core_api.organizations.today_async(db, organization_id)
    conversions = await _household_conversions(
        db, ingredients, organization_id, uoms_by_id
    )

    if not template_ids:
        return StockContext(
            items_by_template={},
            candidates_by_key=candidates_by_key,
            templates_by_id={},
            uoms_by_id=uoms_by_id,
            today=today,
            conversions=conversions,
            uoms_by_symbol=uoms_by_symbol,
            substitutes=substitutes,
        )

    ids = list(template_ids)
    at_partner = frozenset(
        await core_api.locations.partner_by_place_async(db, organization_id)
    )
    items_by_template = {
        template_id: [item for item in items if item.location_id not in at_partner]
        for template_id, items in (
            await core_api.items.list_with_template_async(db, organization_id, ids)
        ).items()
    }
    templates_by_id = await core_api.product_templates.get_many_async(
        db, organization_id, ids
    )
    return StockContext(
        items_by_template=items_by_template,
        candidates_by_key=candidates_by_key,
        templates_by_id=templates_by_id,
        uoms_by_id=uoms_by_id,
        today=today,
        at_partner=at_partner,
        conversions=conversions,
        uoms_by_symbol=uoms_by_symbol,
        substitutes=substitutes,
    )


def _asks_household_measure(
    ingredients: list[RecipeIngredient], uoms_by_id: dict[UUID, UomDTO]
) -> bool:
    return any(
        (uom := uoms_by_id.get(ingredient.uom_id) if ingredient.uom_id else None)
        is not None
        and canonical_unit_symbol(uom.symbol) in HOUSEHOLD_UNIT_SYMBOLS
        for ingredient in ingredients
    )


async def _household_conversions(
    db: AsyncSession,
    ingredients: list[RecipeIngredient],
    organization_id: UUID,
    uoms_by_id: dict[UUID, UomDTO],
) -> dict[tuple[str, str], MetricConversion]:
    """The conversion table, read only when a line is in a household measure.

    The recipe list would otherwise pay a query per page for nothing. Rows in the
    reader's language win, as on the settings screen and in the AI import.
    """
    if not _asks_household_measure(ingredients, uoms_by_id):
        return {}
    rows = await list_conversions(db, organization_id, get_current_lang())
    return index_conversions(rows)


async def _match_keys_to_catalog(
    db: Any, keys: set[str], organization_id: UUID
) -> dict[str, list[IngredientMatch]]:
    """Rank the catalogue against each lookup key, best candidate first."""
    fragments = {f for key in keys if (f := narrowing_fragment(key))}
    if not fragments:
        return {}
    pools = await core_api.product_templates.search_fuzzy_many_async(
        db, organization_id, sorted(fragments)
    )
    resolved: dict[str, list[IngredientMatch]] = {}
    for key in keys:
        fragment = narrowing_fragment(key)
        pool = pools.get(fragment, []) if fragment else []
        resolved[key] = match_templates(key, pool)
    return resolved


async def get_recipe_availability(
    db: AsyncSession,
    recipe: Recipe,
    organization_id: UUID,
    servings_requested: int | Decimal,
    context: StockContext | None = None,
    scale: Decimal | None = None,
    exclusions: ShoppingExclusions | None = None,
) -> RecipeAvailability:
    """One recipe's availability, optionally flagged with the buy rule.

    With *exclusions* each line says whether the shopping list would leave it out;
    callers that never ask what to buy leave it ``None``.
    """
    if context is None:
        context = await build_stock_context(
            db, list(recipe.ingredients), organization_id
        )

    from ._scaling import resolve_multiplier, rounded_servings, serving_equivalent

    multiplier = resolve_multiplier(recipe.servings, servings_requested, scale)
    exact_servings = serving_equivalent(recipe.servings, multiplier)
    ingredients_result: list[IngredientAvailability] = []

    for ingredient in recipe.ingredients:
        # A requirement rounds up to its unit's step: part of an egg is an egg.
        ingredient_uom = (
            context.uoms_by_id.get(ingredient.uom_id) if ingredient.uom_id else None
        )
        # Reported only when the step changes it, so the card can name what the shown
        # number was rounded from. ``is_on_step`` ignores the multiplier's last-place
        # noise.
        unrounded_qty = Decimal(str(ingredient.quantity)) * multiplier
        required_qty = core_api.uoms.round_up(unrounded_qty, ingredient_uom)
        unrounded_reported = (
            None
            if core_api.uoms.is_on_step(unrounded_qty, ingredient_uom)
            else float(unrounded_qty)
        )
        scaled_orig_qty = None
        if ingredient.original_quantity is not None:
            # In the source's unit, not the line's: half a can stays a half though
            # the line counts whole pieces.
            scaled_orig_qty = float(
                core_api.uoms.quantize(ingredient.original_quantity * multiplier, None)
            )
        line = _check_ingredient_availability(
            ingredient=ingredient,
            required_qty=required_qty,
            context=context,
            household=context.conversion_for(ingredient.name, ingredient_uom),
            household_uom=ingredient_uom,
            original_quantity=scaled_orig_qty,
            unrounded_quantity=unrounded_reported,
            # The rule by which `collect_shopping_items` skips a line: by the
            # ingredient's product link first, by its name otherwise. Both come
            # from the recipe row, not from the matched stock.
            excluded=(
                exclusions.excludes(ingredient.name, ingredient.template_id)
                if exclusions is not None
                else False
            ),
        )
        if line.substitute or line.status in _LACKING and not line.excluded:
            line.substitutes = _proposals(ingredient, context)
        ingredients_result.append(line)

    optional_ids = {i.id for i in recipe.ingredients if i.is_optional}
    non_optional = [
        i for i in ingredients_result if i.ingredient_id not in optional_ids
    ]
    available_count = sum(
        1 for i in non_optional if i.status in ('available', 'available_approx')
    )
    match_pct = available_count / len(non_optional) if non_optional else 1.0

    return RecipeAvailability(
        recipe_id=recipe.id,
        recipe_name=recipe.name,
        servings_requested=rounded_servings(exact_servings),
        scale=float(multiplier),
        match_percentage=round(match_pct, 2),
        ingredients=ingredients_result,
    )


#: The statuses that leave the cook short of a line's goods.
_LACKING: frozenset[str] = frozenset({'missing', 'insufficient', 'unknown'})


def _proposals(
    ingredient: RecipeIngredient, context: StockContext
) -> list[SubstituteSchema]:
    """The named substitutes of a line but the chosen one, those at home first."""
    chosen = context.substitutes.chosen_for(ingredient)
    proposals = [
        _proposal(template, context)
        for template_id in context.substitutes.known_for(ingredient)
        if template_id != chosen
        and (template := context.templates_by_id.get(template_id)) is not None
    ]
    return sorted(proposals, key=lambda p: (not p.at_home, p.name.casefold()))


def _proposal(template: ProductTemplateDTO, context: StockContext) -> SubstituteSchema:
    """How much of one substitute is at home, in its own measure, and where."""
    usable = usable_items(
        fefo_order(context.items_by_template.get(template.id, []), context.today),
        context.today,
    )
    if not sum(Decimal(str(item.quantity or 0)) for item in usable):
        return SubstituteSchema(template_id=template.id, name=template.name)
    first = usable[0]
    unit = context.uoms_by_id.get(first.uom_id) if first.uom_id else None
    total = total_available(usable, unit, template, context.uoms_by_id)
    held = Decimal(str(first.quantity or 0)) if total is None else total
    return SubstituteSchema(
        template_id=template.id,
        name=template.name,
        at_home=True,
        # Records in measures that do not meet are not added up.
        available_quantity=float(held),
        uom_symbol=_uom_symbol(first),
        location=_location_name(first),
    )


def chosen_product(
    ingredient: RecipeIngredient, context: StockContext
) -> ProductTemplateDTO | None:
    """The substitute a line is to be cooked with, so what it counts against."""
    chosen = context.substitutes.chosen_for(ingredient)
    return context.templates_by_id.get(chosen) if chosen else None


def _line_stock(
    ingredient: RecipeIngredient, context: StockContext
) -> tuple[list[ItemDTO], str | None, ProductTemplateDTO | None]:
    """The stock a line is cooked from: the chosen substitute's, else its own."""
    chosen = context.substitutes.chosen_for(ingredient)
    if chosen is None:
        return _resolve_stock(ingredient, context)
    return (
        context.items_by_template.get(chosen, []),
        'exact',
        context.templates_by_id.get(chosen),
    )


def _resolve_stock(
    ingredient: RecipeIngredient, context: StockContext
) -> tuple[list[ItemDTO], str | None, ProductTemplateDTO | None]:
    """Return the stock backing this ingredient, how it was found, and its template.

    The ingredient's own template wins when it has stock, else the best-ranked name
    match that does. One template, never the union of candidates: "Cukier waniliowy"
    added onto "Cukier biały" is a total nobody can cook with, and a pack size only
    means anything for a single product.
    """
    if ingredient.template_id:
        items = context.items_by_template.get(ingredient.template_id, [])
        if items:
            return items, 'exact', context.templates_by_id.get(ingredient.template_id)

    key = matching_key(ingredient)
    for match in context.candidates_by_key.get(key, []) if key else []:
        items = context.items_by_template.get(match.template_id, [])
        if items:
            return items, 'fuzzy', context.templates_by_id.get(match.template_id)

    return [], None, None


def resolve_template(
    ingredient: RecipeIngredient, context: StockContext
) -> ProductTemplateDTO | None:
    """Return the catalogue product this ingredient stands for, stocked or not.

    A candidate with stock comes first, because a shopping list deducts against it.
    Otherwise the best-ranked name match, so two spellings of an out-of-stock product
    aggregate onto one line.
    """
    _, _, stocked = _resolve_stock(ingredient, context)
    if stocked is not None:
        return stocked

    key = matching_key(ingredient)
    for match in context.candidates_by_key.get(key, []) if key else []:
        candidate = context.templates_by_id.get(match.template_id)
        if candidate is not None:
            return candidate

    if ingredient.template_id:
        return context.templates_by_id.get(ingredient.template_id)
    return None


def measures_meet(
    ingredient: RecipeIngredient,
    template: ProductTemplateDTO,
    context: StockContext,
) -> bool:
    """Whether the availability comparison would weigh this line against *template*.

    Against its stock when it has any, else against the unit it is counted in; a
    product that names no unit refuses nothing. When this is False ("Salt, 1" against
    bags of crisps), the product's macros or pack weight must not be borrowed for the
    line either.
    """
    items = context.items_by_template.get(template.id, [])
    if items:
        total = total_available(
            items,
            ingredient.uom,
            template,
            context.uoms_by_id,
            household=context.conversion_for(ingredient.name, ingredient.uom),
            household_uom=ingredient.uom,
            uoms_by_symbol=context.uoms_by_symbol,
        )
        return total is not None
    stock_uom = context.uoms_by_id.get(template.uom_id) if template.uom_id else None
    if stock_uom is None:
        return True
    converted = convert_line_qty_for_template(
        Decimal('1'),
        stock_uom,
        ingredient.uom,
        template,
        context.uoms_by_id,
        household=context.conversion_for(ingredient.name, ingredient.uom),
        household_uom=ingredient.uom,
        uoms_by_symbol=context.uoms_by_symbol,
    )
    return converted is not None


def usable_items(items: list[ItemDTO], today: date) -> list[ItemDTO]:
    """The stock fit to cook with: what is not past its date, in the order given."""
    return [item for item in items if not is_past(item, today)]


def total_available(
    items: list[ItemDTO],
    ingredient_uom: Any,
    template: ProductTemplateDTO | None,
    uoms_by_id: dict[UUID, UomDTO],
    *,
    household: MetricConversion | None = None,
    household_uom: Any = None,
    uoms_by_symbol: dict[str, UomDTO] | None = None,
) -> Decimal | None:
    """Sum the stock in the recipe's unit, or None when the measures don't meet."""
    total = Decimal('0')
    for item in items:
        item_uom = uoms_by_id.get(item.uom_id) if item.uom_id else None
        converted = convert_line_qty_for_template(
            Decimal(str(item.quantity or 0)),
            item_uom,
            ingredient_uom,
            template,
            uoms_by_id,
            household=household,
            household_uom=household_uom,
            uoms_by_symbol=uoms_by_symbol,
        )
        if converted is None:
            return None
        total += converted
    return total


def _check_ingredient_availability(
    ingredient: RecipeIngredient,
    required_qty: Decimal,
    context: StockContext,
    household: MetricConversion | None = None,
    household_uom: Any = None,
    original_quantity: float | None = None,
    unrounded_quantity: float | None = None,
    excluded: bool = False,
) -> IngredientAvailability:
    uom_symbol = ingredient.uom.symbol if ingredient.uom else None
    base: dict[str, Any] = {
        'ingredient_id': ingredient.id,
        'name': ingredient.name,
        'display_text': ingredient.display_text,
        'section_name': ingredient.section_name,
        'required_quantity': float(required_qty),
        'required_quantity_unrounded': unrounded_quantity,
        'required_uom': uom_symbol,
        'required_uom_id': ingredient.uom_id,
        'original_quantity': original_quantity,
        'original_unit_text': ingredient.original_unit_text,
        'original_unit_symbol': original_unit_symbol(ingredient.original_unit_text),
        'is_linked': ingredient.template_id is not None,
        'template_name': ingredient.template_name,
        'is_spice': ingredient.is_spice,
        'excluded': excluded,
    }

    items, match_type, template = _line_stock(ingredient, context)
    chosen = context.substitutes.chosen_for(ingredient)
    if chosen is not None and template is not None:
        base['substitute'] = ChosenSubstitute(template_id=chosen, name=template.name)

    if not items:
        nameable = bool(ingredient.template_id) or matching_key(ingredient) is not None
        return IngredientAvailability(
            **base,
            status='missing' if nameable else 'unknown',
            short_quantity=float(required_qty) if nameable else None,
            match_type=None,
            best_item=None,
            alternative_items=[],
        )

    base['stock_product_name'] = template.name if template else None
    sorted_items = fefo_order(items, context.today)
    best = sorted_items[0]
    # Stock past its date counts towards nothing: a fridge holding only spoiled
    # chicken does not make the curry cookable.
    usable = usable_items(sorted_items, context.today)
    if not usable:
        return IngredientAvailability(
            **base,
            status='missing',
            short_quantity=float(required_qty),
            match_type=match_type,
            quantities_comparable=True,
            available_quantity=0.0,
            available_uom=uom_symbol,
            best_item=_item_to_schema(best, None, today=context.today),
            alternative_items=[
                _item_to_schema(i, None, today=context.today) for i in sorted_items[1:5]
            ],
        )
    total = total_available(
        usable,
        ingredient.uom,
        template,
        context.uoms_by_id,
        household=household,
        household_uom=household_uom,
        uoms_by_symbol=context.uoms_by_symbol,
    )

    short_quantity: float | None = None
    if total is None:
        # The goods are there; only the measures refuse to meet. A status of its own
        # keeps the line out of the "available" counts, and both raw readings travel
        # along.
        comparable = False
        status = 'incomparable'
        raw_total = sum((Decimal(str(i.quantity or 0)) for i in usable), Decimal('0'))
        available_quantity = float(raw_total)
        available_uom = best.uom_symbol
    else:
        comparable = True
        available_quantity = float(total)
        available_uom = uom_symbol
        if total < required_qty:
            status = 'insufficient'
            short_quantity = float(required_qty - total)
        elif match_type == 'exact':
            status = 'available'
        else:
            status = 'available_approx'

    return IngredientAvailability(
        **base,
        status=status,
        short_quantity=short_quantity,
        match_type=match_type,
        quantities_comparable=comparable,
        available_quantity=available_quantity,
        available_uom=available_uom,
        best_item=_item_to_schema(
            best, fefo_days_left(sorted_items, context.today), today=context.today
        ),
        alternative_items=[
            _item_to_schema(i, None, today=context.today) for i in sorted_items[1:5]
        ],
    )


async def _find_available_items(
    db: AsyncSession,
    ingredient: RecipeIngredient,
    organization_id: UUID,
) -> list[ItemDTO]:
    """Return the stock fit to cook with for one ingredient, FEFO-ordered.

    Stock past its date is left out: a picker must not be sent to fetch it.
    """
    context = await build_stock_context(db, [ingredient], organization_id)
    items, _, _ = _line_stock(ingredient, context)
    return fefo_order(
        (item for item in items if not is_past(item, context.today)), context.today
    )


def stock_coverage(recipe: Recipe, avail: RecipeAvailability) -> tuple[int, int]:
    """How many of the recipe's required ingredients are on the shelf, of how many.

    Optional ingredients count towards neither number. The one place this pair is
    counted, so the card and the planner's suggestions agree.
    """
    optional_ids = {i.id for i in recipe.ingredients if i.is_optional}
    required = [i for i in avail.ingredients if i.ingredient_id not in optional_ids]
    available = sum(
        1 for i in required if i.status in ('available', 'available_approx')
    )
    return available, len(required)


def _availability_summary(recipe: Recipe, avail: RecipeAvailability) -> RecipeList:
    """One recipe as the list sees it, with the availability numbers attached."""
    optional_ids = {i.id for i in recipe.ingredients if i.is_optional}
    required = [i for i in avail.ingredients if i.ingredient_id not in optional_ids]
    available, total = stock_coverage(recipe, avail)
    return RecipeList.model_validate(recipe).model_copy(
        update={
            'ingredients_total': total,
            'ingredients_available': available,
            # In neither "have" nor "missing": their measure cannot be compared with
            # the shelf's.
            'ingredients_incomparable': sum(
                1 for i in required if i.status == 'incomparable'
            ),
            'incomparable_names': [
                i.name for i in required if i.status == 'incomparable'
            ],
            # Short counts as missing here: the card names everything that stands
            # between the reader and cooking this.
            'missing_names': [
                i.name for i in required if i.status in ('missing', 'insufficient')
            ],
            'match_percentage': avail.match_percentage,
        }
    )


async def annotate_recipes_with_availability(
    db: AsyncSession,
    recipes: list[Recipe],
    organization_id: UUID,
    servings: int | None = None,
) -> list[RecipeList]:
    """Attach the availability summary to a page of recipes.

    One stock context serves the whole page, and the numbers come from the same
    function as the detail screen, the cooking session and the planner.
    """
    if not recipes:
        return []
    context = await build_stock_context(
        db, [ing for r in recipes for ing in r.ingredients], organization_id
    )
    result = []
    for recipe in recipes:
        avail = await get_recipe_availability(
            db,
            recipe,
            organization_id,
            servings or recipe.servings,
            context=context,
        )
        result.append(_availability_summary(recipe, avail))
    return result


async def get_available_recipes(
    db: AsyncSession,
    organization_id: UUID,
    min_match: float = 1.0,
    servings: int | None = None,
    tags: list[str] | None = None,
) -> list[RecipeList]:
    """Recipes whose ingredients are on the shelf, with their summary.

    The default asks for every ingredient. A caller who wants the near misses too
    passes a lower ``min_match`` and says so on screen.
    """
    recipes, _ = await list_recipes(db, organization_id, tags=tags, limit=200)
    # A recipe with no ingredients is short of nothing and says nothing about the
    # shelf, so it is not an answer here.
    annotated = await annotate_recipes_with_availability(
        db, [r for r in recipes if r.ingredients], organization_id, servings
    )
    matched = [(r.match_percentage or 0.0, r) for r in annotated]
    matched.sort(key=lambda pair: pair[0], reverse=True)
    return [recipe for share, recipe in matched if share >= min_match]
