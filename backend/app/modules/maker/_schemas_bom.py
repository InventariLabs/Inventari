"""Pydantic schemas for Bill of Materials (BOM) endpoints."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class BoMLineRead(BaseModel):
    """Output schema for a BOM line."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    #: The recipe the line belongs to — the one its edit is addressed to.
    recipe_id: UUID
    parent_template_id: UUID
    child_template_id: UUID
    qty_per_batch: Decimal
    uom_id: UUID | None = None
    unit: str
    yield_loss_pct: Decimal
    #: Always made through its own recipe, never taken from its stock.
    make_fresh: bool = False
    #: The class the line stands for, filled at a run by any product.
    group_name: str | None = None
    #: What other modules keep on this record, one key per module.
    meta_data: dict[str, Any] = Field(default_factory=dict)
    notes: str | None
    created_at: datetime
    updated_at: datetime
    # Denormalised display name (None when the template was deleted).
    child_template_name: str | None = None
    # The ingredient's picture is its product's picture — same source of
    # truth the catalog rows use.
    child_template_image_url: str | None = None
    # The price typed once on the product, for an ingredient the stock
    # records and the suppliers do not price. It is the fallback the shared
    # estimate asks last; the line carries it so the formula's own screen can
    # show it and offer to set it.
    typed_unit_price: Decimal | None = None
    #: Whether the estimate actually used that price. The cost layers and a
    #: supplier quote answer first, so a typed price can sit on a product
    #: while the line is costed by something else — and a card that showed it
    #: plainly beside a different figure read as if it were in use.
    typed_unit_price_in_use: bool = False
    #: Where the recipe's cost estimate got this ingredient's price: the cost
    #: layers of its stock, a supplier's quote, the typed price, the
    #: ingredient's own recipe, or nothing ('unknown'). Null outside the
    #: recipe read.
    price_source: Literal['layers', 'supplier', 'typed', 'recipe', 'unknown'] | None = (
        None
    )
    #: The price the estimate used, per ``stock_uom_id`` (the line's unit when
    #: the product names none), in the organization's currency. Null where
    #: nothing prices the ingredient, where its own recipe does, and outside
    #: the recipe read.
    used_unit_price: Decimal | None = None
    #: The unit the ingredient is stocked in, which both prices are per. A
    #: line may name another unit (0.22 kg of salt kept in grams). Null when
    #: the product's card names none, and then the line's own unit stands in,
    #: as the cost rollup reads it.
    stock_uom_id: UUID | None = None
    #: In the multi-level tree: this line's quantity, in its unit, as one batch
    #: of the root recipe takes it — a sub-assembly's lines scaled to what the
    #: line above takes of it. Null outside the tree.
    qty_taken: Decimal | None = None
    #: For an ingredient that has a recipe of its own: what its stock holds
    #: now, in the line's unit — the part of a run a shelf covers before
    #: the recipe is used. Null for an ingredient with no recipe, or when the
    #: line's unit has no bridge to the stock's.
    stock_on_hand: Decimal | None = None
    #: The line's unit cannot be read as the ingredient's stock unit, so its
    #: quantity means nothing a run can take off the shelf. A run refuses such
    #: a line; the composition tab marks it as needing a unit before the next
    #: run instead of letting the refusal be the first word.
    unit_mismatch: bool = False


class BoMTemplateIdsResponse(BaseModel):
    """Ids of the product templates that have a formula, for list filtering."""

    template_ids: list[UUID]


class BoMSummaryItem(BaseModel):
    """One row of the batched BOM-existence query."""

    template_id: UUID
    line_count: int
    # Default recipe for this template (link target for badges/slots).
    default_recipe_id: UUID | None = None


class BoMSummaryResponse(BaseModel):
    """Batched BOM summary for a list of templates (product-list badges)."""

    items: list[BoMSummaryItem]


class WhereUsedItem(BaseModel):
    """One recipe whose BOM consumes a given child template."""

    recipe_id: UUID
    recipe_name: str
    output_template_id: UUID
    output_template_name: str | None = None
    # Consumption per batch of the using recipe (for the where-used view).
    qty_per_batch: Decimal
    unit: str


class BomMoveRequest(BaseModel):
    """Input for POST /bom/{line_id}/move — reparent an existing line."""

    new_parent_template_id: UUID


class BomTreeNode(BaseModel):
    """Recursive BOM tree node — a line + nested children."""

    line: BoMLineRead | None
    children: list[BomTreeNode]


class BomTreeResponse(BaseModel):
    """Output for GET /bom/tree/{template_id} — full hierarchy under parent."""

    parent_template_id: UUID
    root: BomTreeNode
