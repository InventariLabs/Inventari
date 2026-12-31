"""Shopping list generation for meal plans."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from app.core.contracts import (
    ProductTemplateDTO,
    ShoppingListItemCreateDTO,
    ShoppingListItemDTO,
    UomDTO,
)
from app.core.contracts.events import RecipeMealPlanGeneratedPayload
from app.core.datetimes import format_date_for
from app.core.db_utils import acquire_advisory_lock
from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api
from app.core.utils import isoformat_or_none
from app.i18n import Language
from app.modules.shopping_lists.shopping_lists_api import shopping_lists_api

from ._availability import (
    StockContext,
    build_stock_context,
    chosen_product,
    resolve_template,
    total_available,
    usable_items,
)
from ._constants import localized
from ._helpers import _round_shopping_qty
from ._meal_plan_async_schema import _require_plan_async
from ._meal_plan_helpers import (
    PlannedProductLine,
    _get_effective_servings,
    listed_meals_of,
    planned_products_async,
)
from ._name_matching import match_key
from ._scaling import resolve_multiplier
from ._shopping_overlap import lines_listed_elsewhere
from ._shopping_rule import load_exclusions, quantity_to_buy
from ._uom_helpers import convert_line_qty_for_template
from .events import RecipeEvent
from .models import (
    MealPlan,
    Recipe,
    RecipeIngredient,
)
from .schemas import (
    ShoppingListGenerationResult,
    _GeneratedItem,
)
from .unit_conversion_service import MetricConversion

# List name and item notes per request language.
_NOTES_LABELS: dict[str, str] = {
    'en': 'Needed by: {date}',
    'pl': 'Potrzebne do: {date}',
    'de': 'Benötigt bis: {date}',
    'fr': 'Nécessaire avant le : {date}',
    'es': 'Necesario para: {date}',
    'pt': 'Necessário até: {date}',
}

_LIST_NAME_LABELS: dict[str, str] = {
    'en': 'Shopping list \u2014 {plan}',
    'pl': 'Lista zakupów \u2014 {plan}',
    'de': 'Einkaufsliste \u2014 {plan}',
    'fr': 'Liste de courses \u2014 {plan}',
    'es': 'Lista de la compra \u2014 {plan}',
    'pt': 'Lista de compras \u2014 {plan}',
}


# For goods whose measure on the shelf cannot be compared with the recipe's: buying the
# full amount and saying so beats a deficit computed across incompatible units. This is
# the composed fallback in `notes`; the interface renders its own from `note_data`.
_CHECK_STOCK_LABELS: dict[str, str] = {
    'en': 'Check stock: {available} in stock, recipe needs {required}',
    'pl': 'Sprawdź stan: {available} na stanie, przepis wymaga {required}',
    'de': 'Bestand prüfen: {available} vorhanden, Rezept braucht {required}',
    'fr': 'Vérifier le stock : {available} en stock, la recette demande {required}',
    'es': 'Comprobar existencias: {available} en stock, la receta necesita {required}',
    'pt': 'Verificar estoque: {available} em estoque, a receita precisa de {required}',
}

# The line was deducted against a product of a different name: say which, so the user
# can see why something was subtracted.
_APPROX_MATCH_LABELS: dict[str, str] = {
    'en': 'Matched by name to "{product}"',
    'pl': 'Dopasowano po nazwie do „{product}”',
    'de': 'Über den Namen "{product}" zugeordnet',
    'fr': 'Rapproché par le nom de « {product} »',
    'es': 'Emparejado por nombre con «{product}»',
    'pt': 'Associado pelo nome a "{product}"',
}


def _written_date(value: date, lang: str) -> str:
    """The date as that language's interface writes it; the note is prose a person
    reads.
    """
    return format_date_for(lang, value)


def _measured(quantity: Decimal, uom: UomDTO | None) -> str:
    """Render a quantity for a note a person reads: "7 pcs", not "7.000 pcs"."""
    trimmed = f'{quantity.normalize():f}'
    return f'{trimmed} {uom.symbol}' if uom else trimmed


@dataclass(frozen=True)
class _StockVerdict:
    """What the shelf says about one aggregated shopping line."""

    covered: bool
    deficit: Decimal
    comparable: bool = True
    available_text: str | None = None
    # The shelf reading in the product's own unit, for the structured note.
    available_qty: Decimal | None = None
    available_uom_id: UUID | None = None


def _line_notes(
    lang: str,
    *,
    needed_by: date | None,
    verdict: _StockVerdict,
    approximate_product: str | None,
    required_text: str,
) -> str | None:
    """Assemble the note a shopping line carries, in the user's language."""
    parts: list[str] = []
    if needed_by:
        parts.append(
            localized(_NOTES_LABELS, lang, date=_written_date(needed_by, lang))
        )
    if not verdict.comparable and verdict.available_text:
        parts.append(
            localized(
                _CHECK_STOCK_LABELS,
                lang,
                available=verdict.available_text,
                required=required_text,
            )
        )
    if approximate_product:
        parts.append(localized(_APPROX_MATCH_LABELS, lang, product=approximate_product))
    return ' · '.join(parts) if parts else None


def _note_data(
    *,
    needed_by: date | None,
    verdict: _StockVerdict,
    required_qty: Decimal,
    required_uom_id: UUID | None,
    approximate_product: str | None,
) -> dict[str, object] | None:
    """The note as structured parts, not a sentence.

    A composed sentence freezes the language of whoever generated the list; the client
    renders the parts, unit symbols included, in the reader's. The composed `notes`
    stays beside it as the fallback.
    """
    data: dict[str, object] = {}
    if needed_by:
        data['needed_by'] = needed_by.isoformat()
    if not verdict.comparable and verdict.available_qty is not None:
        data['check_stock'] = {
            'available_qty': float(verdict.available_qty),
            'available_uom_id': (
                str(verdict.available_uom_id) if verdict.available_uom_id else None
            ),
            'required_qty': float(required_qty),
            'required_uom_id': str(required_uom_id) if required_uom_id else None,
        }
    if approximate_product:
        data['matched_by_name'] = approximate_product
    return data or None


async def _measure_key(
    db: AsyncSession,
    uom: UomDTO | None,
    canonical: dict[UUID | None, tuple[Decimal, str] | None],
) -> str:
    """What *uom* measures: two lines must share it before their numbers may be added.

    The category's reference symbol when the unit converts to one, so ``kg`` and ``g``
    both answer ``g``. A unit with no canonical measure (a piece, a pack, a bottle)
    answers only for itself.

    *canonical* caches the answer, so the unit table is asked once per unit.
    """
    if uom is None:
        return ''
    if uom.id not in canonical:
        canonical[uom.id] = await core_api.uoms.to_canonical_measure_async(
            db, Decimal('1'), uom
        )
    measure = canonical[uom.id]
    return measure[1] if measure else f'uom:{uom.id}'


def _restate(
    qty: Decimal, source: UomDTO | None, target: UomDTO | None
) -> tuple[Decimal, bool]:
    """*qty*, stated in *source*, expressed in *target*; False when it cannot be.

    Two bare numbers with no unit on either side add up as they stand. A refused pair
    gets a row of its own, never the raw number.
    """
    if source is None and target is None:
        return qty, True
    return core_api.uoms.convert_quantity(qty, source, target)


async def _stock_verdict(
    db: AsyncSession,
    org_id: UUID,
    template: ProductTemplateDTO | None,
    required_qty: Decimal,
    ingredient_uom: UomDTO | None,
    uoms_by_id: dict[UUID, UomDTO],
    stock: StockContext,
    household: MetricConversion | None = None,
) -> _StockVerdict:
    """Weigh what is on the shelf against what the plan needs.

    The stock total is converted into the recipe's unit first, through the bridge
    availability uses: "363.6 g short" is never derived from 36.4 cans. A household
    measure goes through the ingredient's conversion row, so tablespoons are weighed
    against grams.

    Stock past its date does not count, or the list would say "in the pantry" over
    goods nobody can cook with.
    """
    if template is None:
        return _StockVerdict(covered=False, deficit=required_qty)

    items = stock.items_by_template.get(template.id, [])
    usable = usable_items(items, stock.today)
    if items and not usable:
        return _StockVerdict(covered=False, deficit=required_qty)

    quants = await core_api.stock.list_quants_async(
        db, org_id, product_template_id=template.id
    )
    # Goods at a partner's place are not in the pantry (``StockContext``).
    quants = [q for q in quants if q.location_id not in stock.at_partner]
    # What is free, not what is on the shelf: goods another document has reserved are
    # spoken for, and counting them would leave the shopper with too little.
    on_hand = sum((q.available_quantity for q in quants), Decimal('0'))
    stock_uom = uoms_by_id.get(template.uom_id) if template.uom_id else None
    available = convert_line_qty_for_template(
        on_hand,
        stock_uom,
        ingredient_uom,
        template,
        uoms_by_id,
        household=household,
        household_uom=ingredient_uom,
        uoms_by_symbol=stock.uoms_by_symbol,
    )

    if available is not None and items:
        # Capped by what is in date: a reservation lowers free stock, a date past
        # lowers what is fit to use.
        in_date = total_available(
            usable,
            ingredient_uom,
            template,
            uoms_by_id,
            household=household,
            household_uom=ingredient_uom,
            uoms_by_symbol=stock.uoms_by_symbol,
        )
        if in_date is not None:
            available = min(available, in_date)

    if available is None:
        return _StockVerdict(
            covered=False,
            deficit=required_qty,
            comparable=False,
            available_text=_measured(on_hand, stock_uom),
            available_qty=on_hand,
            available_uom_id=stock_uom.id if stock_uom else None,
        )
    if available >= required_qty:
        return _StockVerdict(covered=True, deficit=Decimal('0'))
    return _StockVerdict(covered=False, deficit=required_qty - available)


def _line_key(
    line: ShoppingListItemDTO | ShoppingListItemCreateDTO,
) -> tuple[str, UUID | None]:
    """What makes two lines of a list ask for the same goods."""
    return line.name.strip().lower(), line.uom_id


def _lines_kept(
    listed: list[ShoppingListItemDTO], to_buy: list[ShoppingListItemCreateDTO]
) -> int:
    """Open lines a plan wrote earlier that this run does not ask for.

    An update never removes or lowers a line, so they stay even when the pantry covers
    them or their meal left the plan.
    """
    wanted = {_line_key(item) for item in to_buy}
    return sum(
        1
        for line in listed
        if line.source == 'meal_plan'
        and not line.is_purchased
        and _line_key(line) not in wanted
    )


async def _recipes_of(db: AsyncSession, plan: MealPlan) -> dict[UUID, Recipe]:
    """The recipes the plan's meals cook, with their ingredients."""
    recipe_ids = {e.recipe_id for e in plan.entries if e.recipe_id is not None}
    rows = await db.scalars(
        select(Recipe)
        .options(joinedload(Recipe.ingredients).joinedload(RecipeIngredient.uom))
        .where(Recipe.id.in_(list(recipe_ids)))
    )
    return {recipe.id: recipe for recipe in rows.unique().all()}


@dataclass
class _Need:
    """What the plan's meals ask of one product, in one measure."""

    name: str
    needed_qty: Decimal
    uom_id: UUID | None
    template_id: UUID | None
    product: ProductTemplateDTO | None
    needed_by: date
    #: The wording of the line, which names its household measures.
    line_name: str

    @property
    def matched_by_name(self) -> str | None:
        """The product's name, when the ingredient only resembles it."""
        if self.product is None or self.template_id is not None:
            return None
        return self.product.name


async def _needs_of(
    db: AsyncSession,
    plan: MealPlan,
    recipes: dict[UUID, Recipe],
    products: list[PlannedProductLine],
    stock: StockContext,
    uoms_by_id: dict[UUID, UomDTO],
) -> dict[tuple[str, str], _Need]:
    """Add up what the plan's meals take, one row per product and measure.

    The recipes come first, so a product a recipe also asks for stays on the line
    worded as the recipe words it.
    """
    needs: dict[tuple[str, str], _Need] = {}
    #: One of each unit in its category's reference measure.
    canonical: dict[UUID | None, tuple[Decimal, str] | None] = {}

    for entry in plan.entries:
        recipe = recipes.get(entry.recipe_id) if entry.recipe_id else None
        if recipe is None:
            continue
        multiplier = resolve_multiplier(
            recipe.servings, _get_effective_servings(entry, plan, recipe), None
        )

        for ing in recipe.ingredients:
            if ing.is_optional:
                continue

            ing_uom = uoms_by_id.get(ing.uom_id) if ing.uom_id else None
            # A requirement takes the next step of its unit: a third of an egg is an
            # egg to buy, and the nearest step would ask for none.
            scaled_qty = core_api.uoms.round_up(
                Decimal(str(ing.quantity)) * multiplier, ing_uom
            )
            await _add_need(
                db,
                needs,
                _need_of(ing, scaled_qty, entry.date, stock),
                uoms_by_id,
                canonical,
            )

    for line in products:
        await _add_need(
            db,
            needs,
            _Need(
                name=line.name,
                needed_qty=core_api.uoms.round_up(line.quantity, line.uom),
                uom_id=line.uom_id,
                template_id=line.template_id,
                product=stock.templates_by_id.get(line.template_id),
                needed_by=line.date,
                line_name=line.name,
            ),
            uoms_by_id,
            canonical,
        )
    return needs


def _need_of(
    ing: RecipeIngredient, needed_qty: Decimal, needed_by: date, stock: StockContext
) -> _Need:
    """What one meal's line asks to have: the chosen substitute, else its own goods."""
    substitute = chosen_product(ing, stock)
    return _Need(
        name=substitute.name if substitute else ing.name,
        needed_qty=needed_qty,
        uom_id=ing.uom_id,
        template_id=substitute.id if substitute else ing.template_id,
        product=substitute or resolve_template(ing, stock),
        needed_by=needed_by,
        line_name=ing.name,
    )


async def _add_need(
    db: AsyncSession,
    needs: dict[tuple[str, str], _Need],
    need: _Need,
    uoms_by_id: dict[UUID, UomDTO],
    canonical: dict[UUID | None, tuple[Decimal, str] | None],
) -> None:
    """Put one meal's requirement on the line of its product and measure.

    Two wordings of the same goods share a line, but only within one measure:
    "500 g" and "2 pcs" added together are a number in no unit at all.
    """
    uom = uoms_by_id.get(need.uom_id) if need.uom_id else None
    product_key = str(need.product.id) if need.product else match_key(need.name)
    key = (product_key, await _measure_key(db, uom, canonical))

    existing = needs.get(key)
    if existing is None:
        needs[key] = need
        return
    target_uom = uoms_by_id.get(existing.uom_id) if existing.uom_id else None
    converted, mergeable = _restate(need.needed_qty, uom, target_uom)
    if mergeable:
        existing.needed_qty = core_api.uoms.round_up(
            existing.needed_qty + converted, target_uom
        )
        existing.needed_by = min(existing.needed_by, need.needed_by)
        return
    # A shared measure means the units convert, so today's catalogue does not
    # produce this pair. Falling through would overwrite the row under this key,
    # and a line would leave the list silently.
    key = (product_key, f'unconvertible:{need.uom_id}')
    if key in needs:
        needs[key].needed_qty += need.needed_qty
    else:
        needs[key] = need


def _what_is_short(
    need: _Need, verdict: _StockVerdict, uom: UomDTO | None, lang: Language
) -> ShoppingListItemCreateDTO | None:
    """The shopping line for what the shelf does not cover; None when it is nothing."""
    # The same arithmetic as the recipe screen: wanted less what the shelf covers,
    # or the whole requirement when the measures cannot be compared.
    target = quantity_to_buy(
        need.needed_qty,
        need.needed_qty - verdict.deficit,
        comparable=verdict.comparable,
    )
    if target is None:
        return None
    qty = _round_shopping_qty(target, uom)
    if qty <= 0:
        # A deficit that rounds to the unit's zero has nothing to buy, and must
        # not fail the whole plan's list.
        return None
    return ShoppingListItemCreateDTO(
        name=need.name,
        quantity=qty,
        uom_id=need.uom_id,
        source='meal_plan',
        template_id=need.product.id if need.product else None,
        notes=_line_notes(
            lang,
            needed_by=need.needed_by,
            verdict=verdict,
            approximate_product=need.matched_by_name,
            required_text=_measured(need.needed_qty, uom),
        ),
        note_data=_note_data(
            needed_by=need.needed_by,
            verdict=verdict,
            required_qty=need.needed_qty,
            required_uom_id=need.uom_id,
            approximate_product=need.matched_by_name,
        ),
    )


async def _add_to_the_list(
    db: AsyncSession,
    org_id: UUID,
    list_id: UUID,
    already_listed: list[ShoppingListItemDTO],
    to_buy: list[ShoppingListItemCreateDTO],
) -> list[ShoppingListItemCreateDTO]:
    """Bring a list the plan made earlier up to *to_buy*; what was written on it."""
    lines_by_key: dict[tuple[str, UUID | None], list[ShoppingListItemDTO]] = {}
    for line in already_listed:
        lines_by_key.setdefault(_line_key(line), []).append(line)
    new_items: list[ShoppingListItemCreateDTO] = []
    written: list[ShoppingListItemCreateDTO] = []
    for item in to_buy:
        lines = lines_by_key.get(_line_key(item), [])
        if not lines:
            new_items.append(item)
            written.append(item)
            continue
        # The list asks for the sum of its lines, bought ones included. A plan
        # that now needs more tops up the shortfall, on its own open line when
        # there is one and as a new line otherwise. A line is never lowered.
        topped_up = await shopping_lists_api.top_up_async(
            db, list_id, item, lines, org_id
        )
        if topped_up is not None:
            written.append(topped_up)
    if new_items:
        await shopping_lists_api.add_items_async(db, list_id, new_items, org_id)
    return written


async def generate_shopping_list_async(
    db: AsyncSession,
    plan_id: UUID,
    org_id: UUID,
    user_id: UUID,
    lang: Language = 'en',
) -> ShoppingListGenerationResult:
    """Write on the plan's shopping list what its meals need and the shelf lacks.

    A note needs nothing, and an eaten product has already been had.
    """
    # Held to the commit, and taken before the plan is read: a second request then
    # sees the list this one made and tops it up, which adds nothing.
    await acquire_advisory_lock(db, f'recipes.plan_list:{org_id}:{plan_id}')
    plan = await _require_plan_async(db, plan_id, org_id)

    if not any(e.recipe_id or e.template_id for e in plan.entries):
        raise ServiceRejectionError('meal_plan_empty')

    # A plan that already has a list goes on: entries may have been added since, so
    # the list gains the lines it lacks and tops up those that fall short.
    existing_list = None
    if plan.shopping_list_id is not None:
        existing_list = await shopping_lists_api.get_shopping_list_async(
            db, plan.shopping_list_id, org_id
        )

    recipes = await _recipes_of(db, plan)
    uoms_by_id = {
        uom.id: uom for uom in await core_api.uoms.list_for_org_async(db, org_id)
    }
    products = await planned_products_async(
        db, [e for e in plan.entries if e.eaten_at is None], org_id, uoms_by_id
    )
    lines: list[RecipeIngredient | PlannedProductLine] = [
        ing
        for recipe in recipes.values()
        for ing in recipe.ingredients
        if not ing.is_optional
    ]
    lines.extend(products)
    stock = await build_stock_context(db, cast('list[RecipeIngredient]', lines), org_id)
    exclusions = await load_exclusions(db, org_id)
    needs = {
        key: need
        for key, need in (
            await _needs_of(db, plan, recipes, products, stock, uoms_by_id)
        ).items()
        if not exclusions.excludes(need.name, need.template_id)
    }

    to_buy: list[ShoppingListItemCreateDTO] = []
    to_buy_display: list[_GeneratedItem] = []
    available_count = 0
    for key, need in needs.items():
        uom = uoms_by_id.get(need.uom_id) if need.uom_id else None
        verdict = await _stock_verdict(
            db,
            org_id,
            need.product,
            need.needed_qty,
            uom,
            uoms_by_id,
            stock,
            stock.conversion_for(need.line_name, uom),
        )
        if verdict.covered:
            available_count += 1
            continue
        line = _what_is_short(need, verdict, uom, lang)
        if line is None:
            continue
        to_buy.append(line)
        to_buy_display.append(
            _GeneratedItem(
                key=':'.join(key),
                name=need.name,
                quantity=line.quantity,
                uom_id=need.uom_id,
                uom_symbol=uom.symbol if uom else None,
                needed_by=isoformat_or_none(need.needed_by),
                quantities_comparable=verdict.comparable,
                matched_approximately=need.matched_by_name is not None,
            )
        )

    kept_count = 0
    if existing_list is not None:
        sl = existing_list
        already_listed = await shopping_lists_api.get_list_items_async(
            db, sl.id, org_id
        )
        kept_count = _lines_kept(already_listed, to_buy)
        written = await _add_to_the_list(db, org_id, sl.id, already_listed, to_buy)
    else:
        plan_name = plan.name or f'Meal Plan {plan.start_date} \u2013 {plan.end_date}'
        sl = await shopping_lists_api.create_shopping_list_async(
            db,
            org_id,
            user_id,
            name=localized(_LIST_NAME_LABELS, lang, plan=plan_name),
            lang=lang,
        )
        if to_buy:
            await shopping_lists_api.add_items_async(db, sl.id, to_buy, org_id)
        written = to_buy

    plan.shopping_list_id = sl.id
    # The plan screen compares against what the list was made from.
    plan.listed_meals = listed_meals_of(plan)
    await db.flush()
    await core_api.events.emit_transactional_async(
        db,
        RecipeEvent.MEAL_PLAN_GENERATED,
        RecipeMealPlanGeneratedPayload(
            organization_id=str(org_id),
            plan_id=str(plan_id),
            shopping_list_id=str(sl.id),
            to_buy_count=len(to_buy),
        ),
    )
    await db.flush()

    return ShoppingListGenerationResult(
        shopping_list_id=sl.id,
        total_ingredients=len(needs),
        available_count=available_count,
        to_buy_count=len(to_buy),
        kept_count=kept_count,
        items=to_buy_display,
        on_other_lists=await lines_listed_elsewhere(
            db, org_id, written, list_id=sl.id, uoms_by_id=uoms_by_id
        ),
    )
