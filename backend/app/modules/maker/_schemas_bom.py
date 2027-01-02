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
    child_template_image_url: str | None = None
    # The price typed once on the product; the estimate asks it last, after
    # the stock records and the suppliers.
    typed_unit_price: Decimal | None = None
    #: Whether the estimate used that price: the cost layers and a supplier's
    #: quote answer first.
    typed_unit_price_in_use: bool = False
    #: Where the recipe's cost estimate got this ingredient's price: the cost
    #: layers of its stock, a supplier's quote, the typed price, the
    #: ingredient's own recipe, or nothing ('unknown'). Null outside the
    #: recipe read.
    price_source: Literal['layers', 'supplier', 'typed', 'recipe', 'unknown'] | None = (
        None
    )
    #: The price the estimate used, per ``stock_uom_id`` (the line's unit when
    #: that is null), in the organization's currency. Null where nothing prices
    #: the ingredient or its own recipe does, and outside the recipe read.
    used_unit_price: Decimal | None = None
    #: The unit the ingredient is stocked in, which both prices are per; a line
    #: may name another. Null when the product's card names none.
    stock_uom_id: UUID | None = None
    #: The units the product's card states the weight or volume of one stock
    #: unit in; the line may be written in their kinds too. Empty outside the
    #: recipe read.
    measure_uom_ids: list[UUID] = Field(default_factory=list)
    #: Only in the multi-level tree: the quantity one batch of the root recipe
    #: takes, in the line's unit, a sub-assembly's lines scaled accordingly.
    qty_taken: Decimal | None = None
    #: What the shelf holds of an ingredient with a recipe of its own, in the
    #: line's unit; a run takes it before making more. Null without a recipe,
    #: or when the line's unit cannot be converted to the stock's.
    stock_on_hand: Decimal | None = None
    #: What stands in batches on hold beside ``stock_on_hand``, in the same unit.
    #: A run comes up short of it rather than making it again. Null without any.
    stock_held: Decimal | None = None
    #: The line's unit cannot be converted to the ingredient's stock unit. A
    #: run refuses such a line, so the composition tab marks it beforehand.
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
