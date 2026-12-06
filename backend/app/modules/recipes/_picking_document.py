"""Optional RW document registration for completed picking sessions.

Cross-module integration (documents) with graceful degradation:
- toggle ``register_production_as_document`` (per-org module setting,
  default off) enables the audit-trail document
- when the warehouse module is disabled, this is a silent no-op

The document is created as DRAFT: the stock was already consumed by the
picking flow (``core_api.items.update_quantity_async``), so confirming or
completing it would double-apply the stock delta. The draft keeps the
movement in the document register for audit/accounting exports.
"""

from __future__ import annotations

import logging
from decimal import Decimal, InvalidOperation
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import select

from app.core.module_sdk import PRICE_SCALE
from app.core.money import quantise
from app.core.public_api import core_api

from .models import PickingSession, PickingSessionItem, RecipeIngredient

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

log = logging.getLogger(__name__)


def _ingredient_uom(
    info: dict[UUID, tuple[UUID | None, str]], item: PickingSessionItem
) -> UUID | None:
    if item.ingredient_id and item.ingredient_id in info:
        return info[item.ingredient_id][0]
    return None


def _ingredient_label(
    info: dict[UUID, tuple[UUID | None, str]], item: PickingSessionItem
) -> str:
    """Name the line — falling back to the snapshot when the ingredient is gone."""
    if item.ingredient_id and item.ingredient_id in info:
        return info[item.ingredient_id][1]
    return item.ingredient_name or ''


def _picked_stock_quantity(item: PickingSessionItem) -> Decimal | None:
    """How much this ingredient took off the shelf, in the records' own unit.

    The picking flow writes the breakdown for undo; ``quantity_consumed`` is
    the same consumption stated in the recipe's unit, which is what the
    document line says. A row without a breakdown cannot name the stock
    amount, and the caller keeps the stored rate as it stands.
    """
    entries = item.picked_items if isinstance(item.picked_items, list) else None
    if not entries:
        return None
    total = Decimal('0')
    seen = False
    for entry in entries:
        try:
            total += Decimal(str(entry['quantity']))
        except (InvalidOperation, KeyError, TypeError, ValueError):
            continue
        seen = True
    return total if seen else None


def _line_unit_price(
    rate: Decimal | None, stock_quantity: Decimal | None, line_quantity: Decimal
) -> Decimal | None:
    """Restate the stock-unit rate per the unit the line states.

    A recipe line of 200 g taken from a one-kilogram piece carries the price
    of the whole piece; multiplied by grams it booked a thousand times the
    cost. The ratio of what left the shelf to what the line says puts the
    rate on the line's own unit. Six places keep a per-gram price to the
    grosz of the piece it came from.
    """
    if (
        rate is None
        or stock_quantity is None
        or stock_quantity == 0
        or line_quantity <= 0
    ):
        return rate
    return quantise(rate * stock_quantity / line_quantity, PRICE_SCALE)


_SETTING_KEY = 'register_production_as_document'

# Document notes per request language (fallback: English). Server-generated
# content must not be hardcoded English — see protocol_service pattern.
_NOTES_LABELS: dict[str, str] = {
    'en': 'Recipe production: {recipe} — stock already taken while picking the ingredients',
    'pl': 'Produkcja z receptury: {recipe} — stan został już pobrany przy kompletacji składników',
    'de': 'Rezeptproduktion: {recipe} — Bestand bereits beim Kommissionieren der Zutaten entnommen',
    'fr': 'Production de recette : {recipe} — stock déjà prélevé lors de la préparation des ingrédients',
    'es': 'Producción de receta: {recipe} — existencias ya retiradas al preparar los ingredientes',
    'pt': 'Produção de receita: {recipe} — estoque já retirado ao separar os ingredientes',
}


async def register_picking_as_document_async(
    db: AsyncSession,
    session: PickingSession,
    org_id: UUID,
    user_id: UUID,
    lang: str = 'en',
) -> str | None:
    """Create an RW audit document for a completed picking session.

    Returns the document id, or ``None`` when the feature is off, the
    warehouse module is disabled, or there is nothing to record.
    """
    enabled = await core_api.settings.get_async(
        db, org_id, 'recipes', _SETTING_KEY, default=False
    )
    if not enabled:
        return None

    docs_enabled = await core_api.organizations.is_module_enabled_async(
        db, org_id, 'warehouse'
    )
    if not docs_enabled:
        return None

    picked = [i for i in session.items if i.status == 'picked' and i.item_id]
    if not picked:
        return None

    # Read before the savepoint: its rollback expires what was written inside,
    # and an expired attribute cannot be loaded from the log call below.
    session_id = session.id
    try:
        # A savepoint, so that a database error undoes the registration alone
        # and leaves the caller's transaction usable.
        async with db.begin_nested():
            from app.modules.warehouse.schemas import DocumentCreate, DocumentLineCreate
            from app.modules.warehouse.warehouse_api import warehouse_api

            first_item_id = picked[0].item_id
            if first_item_id is None:
                return None
            first_item = await core_api.items.get_async(db, org_id, first_item_id)
            source_location_id = first_item.location_id if first_item else None
            if source_location_id is None:
                log.warning(
                    'register_picking_as_document: picked item %s has no storage '
                    'location — skipping RW document for session %s',
                    picked[0].item_id,
                    session.id,
                )
                return None

            # UOM + name per ingredient (loaded explicitly — the session loader
            # does not selectinload PickingSessionItem.ingredient).
            ingredient_info: dict[UUID, tuple[UUID | None, str]] = {}
            ingredient_ids = [i.ingredient_id for i in picked if i.ingredient_id]
            result = await db.execute(
                select(
                    RecipeIngredient.id, RecipeIngredient.uom_id, RecipeIngredient.name
                ).where(RecipeIngredient.id.in_(ingredient_ids))
            )
            for ing_id, uom_id, name in result.all():
                ingredient_info[ing_id] = (uom_id, name)

            lines = []
            for item in picked:
                quantity = item.quantity_consumed or Decimal('0')
                if quantity <= 0:
                    continue
                lines.append(
                    DocumentLineCreate.carrying(
                        item_id=item.item_id,
                        expected_quantity=quantity,
                        uom_id=_ingredient_uom(ingredient_info, item),
                        # The valuation snapshot was taken at consume time —
                        # the same layer the picking flow used, never
                        # recomputed — and is restated per the line's unit.
                        unit_price=_line_unit_price(
                            item.consumed_valuation_rate,
                            _picked_stock_quantity(item),
                            quantity,
                        ),
                        # Internal consumption is not a sale: no VAT is
                        # charged, so the line names zero instead of letting
                        # the profile's country rate fill it in.
                        tax_rate=Decimal('0'),
                        notes=_ingredient_label(ingredient_info, item),
                    )
                )

            # Recipe identity in the notes (session.recipe is selectin-loaded;
            # fall back to the id if the relation was never populated).
            recipe_name = (
                session.recipe.name if session.recipe else str(session.recipe_id)
            )

            doc = await warehouse_api.create_document_draft_async(
                db,
                org_id,
                DocumentCreate(
                    type='INTERNAL_OUT',
                    source_location_id=source_location_id,
                    lines=lines,
                    notes=_NOTES_LABELS.get(lang, _NOTES_LABELS['en']).format(
                        recipe=recipe_name
                    ),
                    # The recipe, not the session: the recipe has a page (its
                    # cooking history lists this document), the session none.
                    # The screens read the prefix as words and a link.
                    external_reference=f'recipe:{session.recipe_id}',
                ),
                user_id,
            )

            # Link session → document (parsed by the cooking history UI)
            existing = (session.notes or '').strip()
            session.notes = (
                f'{existing}\ndocument: {doc.id}'.strip()
                if existing
                else f'document: {doc.id}'
            )
            await db.flush()
            log.info(
                'Registered RW document %s for picking session %s (%d lines)',
                doc.id,
                session.id,
                len(lines),
            )
            return str(doc.id)
    except Exception:  # audit trail must never break completion
        log.exception(
            'register_picking_as_document: failed for session %s — '
            'completion continues without document',
            session_id,
        )
        return None
