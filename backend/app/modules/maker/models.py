"""Maker module: recipes, bills of materials, production orders and their lines."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Any, TypedDict

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship, synonym

from app.core.db_facade import Base
from app.core.module_sdk import PRICE_MAX_DIGITS, PRICE_SCALE, utc_now

if TYPE_CHECKING:
    from app.models.product_template import ProductTemplate


class MissingEntry(TypedDict):
    """One of ``MakerRecipe.missing_ingredients`` as it is stored."""

    id: str
    name: str
    quantity: str
    uom_id: str | None
    unit: str | None


class MakerRecipe(Base):
    """How to make a product.

    A template may have several recipes (variants), at most one of them
    ``is_default``: the one used where no recipe is named.
    """

    __tablename__ = 'maker_recipes'
    __table_args__ = (
        UniqueConstraint(
            'organization_id',
            'output_template_id',
            'name',
            name='uq_recipe_org_template_name',
        ),
        Index('ix_recipe_org_template', 'organization_id', 'output_template_id'),
        Index(
            'uq_recipe_default_per_template',
            'organization_id',
            'output_template_id',
            unique=True,
            postgresql_where=text('is_default'),
        ),
        CheckConstraint(
            "consumption_rule IN ('ALLOW', 'WARN', 'BLOCK')",
            name='ck_maker_recipe_consumption_rule',
        ),
        CheckConstraint(
            'expected_loss_pct >= 0 AND expected_loss_pct < 100',
            name='ck_maker_recipe_expected_loss',
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)

    #: What other modules keep on this record, one key per module
    #: (``{'<module>': {...}}``), written through ``maker_api`` only.
    meta_data: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
    )
    output_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE'),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    batch_yield_qty: Mapped[Decimal] = mapped_column(
        Numeric(12, 4),
        nullable=False,
        default=Decimal('1'),
    )
    batch_yield_uom_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('uoms.id'),
        nullable=True,
    )
    #: One object per step (``{text, minutes}``); ``minutes`` null when the step
    #: carries no duration.
    process_steps: Mapped[list[dict[str, Any]] | None] = mapped_column(
        JSONB, nullable=True
    )
    reference_price: Mapped[Decimal | None] = mapped_column(
        Numeric(12, 4),
        nullable=True,
    )
    is_default: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
    )
    #: How a run started from its ingredients estimates its output by default:
    #: ``WEIGHT`` or ``LIMITING``. NULL until a run of this recipe was started
    #: that way.
    estimate_method: Mapped[str | None] = mapped_column(String(16), nullable=True)
    #: What closing a run with another quantity of an ingredient than the
    #: formula's does: ``ALLOW`` takes it, ``WARN`` takes it after the person
    #: confirmed the differences named, ``BLOCK`` refuses it.
    consumption_rule: Mapped[str] = mapped_column(
        String(8), nullable=False, default='WARN', server_default='WARN'
    )
    #: The processing loss a batch is expected to have, in percent of the weight
    #: put in. While it is stated, ``batch_yield_qty`` follows from it
    #: (``processing_loss``). NULL: the recipe states its yield, or makes what
    #: goes in.
    expected_loss_pct: Mapped[Decimal | None] = mapped_column(
        Numeric(5, 2), nullable=True
    )
    #: Whether somebody gave ``batch_yield_qty`` (typed it, or took it from a
    #: kitchen recipe's servings or the runs' average). A recipe without one
    #: makes what its batch weighs and follows its ingredients until a yield is
    #: given or a loss stated (``processing_loss``).
    yield_stated: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default='true'
    )
    # Not a foreign key: the recipes module may be disabled or absent. Kept for
    # audit only.
    source_recipe_id: Mapped[uuid.UUID | None] = mapped_column(nullable=True)
    source_snapshot_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    #: The kitchen recipe's ingredients that name no product, so there is no
    #: line for them (``missing_ingredients``). Replace the list, never edit it
    #: in place.
    missing_ingredients: Mapped[list[MissingEntry]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        onupdate=utc_now,
    )

    # Relationships
    lines: Mapped[list[BoMLine]] = relationship(
        back_populates='recipe',
        cascade='all, delete-orphan',
        lazy='selectin',
    )
    cost_lines: Mapped[list[MakerRecipeCostLine]] = relationship(
        back_populates='recipe',
        cascade='all, delete-orphan',
        lazy='selectin',
    )
    output_template: Mapped[ProductTemplate] = relationship(lazy='selectin')


class MakerRecipeCostLine(Base):
    """Fixed cost per batch — labor, packaging, overhead, other."""

    __tablename__ = 'maker_recipe_cost_lines'
    __table_args__ = (
        Index('ix_recipe_cost_recipe', 'recipe_id'),
        Index('ix_recipe_cost_org', 'organization_id'),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    recipe_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('maker_recipes.id', ondelete='CASCADE'),
        nullable=False,
    )
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
    )
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    sort_order: Mapped[int] = mapped_column(default=0)

    recipe: Mapped[MakerRecipe] = relationship(back_populates='cost_lines')


class BoMLine(Base):
    """One ingredient in a recipe's Bill of Materials.

    ``parent_template_id`` is a denormalised copy of
    ``recipe.output_template_id``. The database does not enforce that they are
    equal: a line write takes the parent from its recipe or checks the pair with
    ``bom_service._validate_line_parent``.
    """

    __tablename__ = 'maker_bom_lines'
    __table_args__ = (
        UniqueConstraint(
            'recipe_id',
            'child_template_id',
            name='uq_bom_recipe_child',
        ),
        CheckConstraint('qty_per_batch > 0', name='ck_bom_qty'),
        CheckConstraint(
            'parent_template_id <> child_template_id',
            name='ck_bom_no_self',
        ),
        CheckConstraint(
            'yield_loss_pct >= 0 AND yield_loss_pct <= 100',
            name='ck_bom_yield_range',
        ),
        Index('ix_bom_recipe', 'recipe_id'),
        Index('ix_bom_parent', 'parent_template_id'),
        Index('ix_bom_org', 'organization_id'),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)

    #: What other modules keep on this record, one key per module
    #: (``{'<module>': {...}}``), written through ``maker_api`` only.
    meta_data: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
    )
    recipe_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('maker_recipes.id', ondelete='CASCADE'),
        nullable=False,
    )
    parent_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE'),
        nullable=False,
    )
    child_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE'),
        nullable=False,
    )
    qty_per_batch: Mapped[Decimal] = mapped_column(Numeric(12, 4), nullable=False)
    uom_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('uoms.id'),
        nullable=True,
    )
    unit: Mapped[str] = mapped_column(String(8), nullable=False)
    yield_loss_pct: Mapped[Decimal] = mapped_column(
        Numeric(5, 2),
        nullable=False,
        default=Decimal('0'),
    )
    #: An ingredient with a recipe of its own is taken from its stock first and
    #: made only for what the stock does not cover. A line marked fresh is
    #: always made and never taken from stock (dough mixed on the day).
    #: Meaningless when the ingredient has no recipe.
    make_fresh: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default='false',
    )
    #: The class the line stands for ("Meat class I"): a run started from its
    #: ingredients may fill the line with any other product than its usual one.
    #: NULL: the line takes its own product.
    group_name: Mapped[str | None] = mapped_column(String(60), nullable=True)
    notes: Mapped[str | None] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        onupdate=utc_now,
    )

    recipe: Mapped[MakerRecipe] = relationship(back_populates='lines')


class ProductionOrder(Base):
    """A production run: consume inputs across locations → produce output."""

    __tablename__ = 'maker_production_orders'
    __table_args__ = (
        Index(
            'ix_prod_org_status',
            'organization_id',
            'status',
        ),
        Index('ix_prod_org_output', 'organization_id', 'output_template_id'),
        Index(
            'uq_prod_org_number',
            'organization_id',
            'number',
            unique=True,
            postgresql_where=text('number IS NOT NULL'),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)

    #: What other modules keep on this record, one key per module
    #: (``{'<module>': {...}}``), written through ``maker_api`` only.
    meta_data: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
    )
    # Human-facing run number ("PR/2026/0001"), assigned at creation. NULL on
    # legacy rows, which the interface shows by their short UUID.
    number: Mapped[str | None] = mapped_column(String(32), nullable=True)
    output_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id'),
        nullable=False,
    )
    recipe_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('maker_recipes.id'),
        nullable=True,
    )
    planned_qty: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    actual_qty: Mapped[Decimal | None] = mapped_column(Numeric(12, 3), nullable=True)
    overproduced: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default='false',
    )
    scrap_qty: Mapped[Decimal | None] = mapped_column(Numeric(12, 3), nullable=True)
    output_storage_location_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('storage_locations.id'),
        nullable=False,
    )
    #: The name the API and the contract DTOs give this column.
    output_location_id: Mapped[uuid.UUID] = synonym('output_storage_location_id')
    status: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default='DRAFT',
    )
    total_cost: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    #: What the formula predicted this run would cost, read when it closed. NULL
    #: on runs closed before the estimate was kept.
    estimated_total_cost: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    # The financial result as of completion, kept so that it survives recipe
    # edits and deletes. NULL without a recipe. Six places, like the cost layers
    # it divides.
    unit_cost_snapshot: Mapped[Decimal | None] = mapped_column(
        Numeric(PRICE_MAX_DIGITS, PRICE_SCALE)
    )
    #: The recipe's sale price at completion. Four places: a product kept in
    #: grams may sell at 0.001 a gram.
    reference_price_snapshot: Mapped[Decimal | None] = mapped_column(Numeric(12, 4))
    # reference_price − unit_cost per unit of output; NULL when the recipe had no
    # reference price. Four places, for the same reason.
    result_per_unit: Mapped[Decimal | None] = mapped_column(Numeric(12, 4))
    # result_per_unit × recipe.batch_yield_qty.
    result_per_batch: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    production_date: Mapped[date | None] = mapped_column(Date())
    notes: Mapped[str | None] = mapped_column(String(500))
    # The output's batch as the person named it, else the name the run made up.
    # Every run's output is a batch, so that a recall of an ingredient can
    # follow the run to the goods it made.
    output_lot_name: Mapped[str | None] = mapped_column(String(100))
    #: The batch the output first went into, set when output is filed; a run
    #: filled in portions keeps the first one.
    output_lot_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('stock_lots.id', ondelete='SET NULL'),
        nullable=True,
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id'),
        nullable=True,
    )
    completed_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id'),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancel_reason: Mapped[str | None] = mapped_column(String(500))
    produced_item_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('items.id', ondelete='SET NULL'),
        nullable=True,
    )
    #: The cost layer the run's output opened, when it was completed in one step.
    #: Undoing the run takes the goods off at this layer, not at the product's
    #: oldest: the two differ once the product was made at different costs. NULL
    #: on a run filled in portions (each portion keeps its own layer) and on runs
    #: closed before it was kept.
    output_layer_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('stock_valuation_layers.id', ondelete='SET NULL'),
        nullable=True,
    )
    # Whether the planned consumption already exceeded stock at creation,
    # recomputed when a draft's planned_qty changes. The refusal tells such a
    # run from one whose stock ran out since.
    short_at_create: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default='false',
    )

    #: The four columns of a run started from its ingredients, NULL on a run
    #: planned by its output: how the output was estimated (``WEIGHT`` or
    #: ``LIMITING``); how many batches' worth went in; what one batch gave when it
    #: was estimated, so that ``planned_qty`` is that many batches of it on the
    #: output unit's step; and what went in, which is what the run consumes, one
    #: object per formula line (``ingredient_run.StatedIngredient``).
    estimate_method: Mapped[str | None] = mapped_column(String(16), nullable=True)
    batches_put_in: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    estimate_yield_qty: Mapped[Decimal | None] = mapped_column(Numeric(12, 4))
    ingredient_inputs: Mapped[list[dict[str, Any]] | None] = mapped_column(
        JSONB, nullable=True
    )
    #: The day the run was started and its ingredients left the records. NULL on
    #: a run completed in one step.
    started_on: Mapped[date | None] = mapped_column(Date())
    #: The day a draft was planned for, kept when the run closes on another day
    #: (``production_date`` then holds the day it was made). NULL otherwise.
    planned_for: Mapped[date | None] = mapped_column(Date())
    #: For the as-of valuation: work in progress is held from this instant until
    #: the run closes.
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    #: What the ingredients taken at the start cost, in the organization's money:
    #: the run's work in progress until it finishes. Kept after, because the
    #: finish divides it by what came out. NULL on a run completed in one step.
    material_cost: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    #: The part of a closed run's cost that could not go on the shelf, because
    #: its output was sold or used before the run closed. NULL on a run not
    #: filled in portions.
    unshelved_cost: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    #: The formula's process steps as the run began, one object per step
    #: (``{text, minutes, wait_minutes, done_on, done_time, weight_g}``). A copy,
    #: so that a later edit of the formula does not move a run under way.
    steps: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB, nullable=True)
    #: What a closed run's ingredients and its output weighed, in grams. NULL when
    #: something it took or made has no weight, and on runs closed before the
    #: weights were kept.
    weight_in_g: Mapped[Decimal | None] = mapped_column(Numeric(14, 2))
    weight_out_g: Mapped[Decimal | None] = mapped_column(Numeric(14, 2))
    #: The processing loss the recipe expected when the run closed, in percent of
    #: the weight put in. NULL when its batch could not be weighed.
    expected_loss_pct: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    #: Marked as an especially good batch, one to make again the same way.
    good_batch: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default='false'
    )

    # selectin batches the load, so that lists avoid N+1.
    output_template: Mapped[ProductTemplate] = relationship(lazy='selectin')


class ProductionPortion(Base):
    """One portion of a run's output, put on the shelf before the run closes.

    A vat bottled over three days is three portions of one run, each with its
    own day and batch. The run's actual quantity is their sum once it closes.
    """

    __tablename__ = 'maker_production_portions'
    __table_args__ = (Index('ix_prod_portion_order', 'production_order_id'),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
    )
    production_order_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('maker_production_orders.id', ondelete='CASCADE'),
        nullable=False,
    )
    qty: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    made_on: Mapped[date] = mapped_column(Date(), nullable=False)
    lot_name: Mapped[str | None] = mapped_column(String(100))
    #: The record the portion opened on the shelf.
    item_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('items.id', ondelete='SET NULL'),
        nullable=True,
    )
    #: What the portion was booked at per unit, so that the closing portion can
    #: carry the rest of the run's cost. Six places, like the layer it opens.
    unit_cost: Mapped[Decimal | None] = mapped_column(
        Numeric(PRICE_MAX_DIGITS, PRICE_SCALE)
    )
    #: The cost layer the portion opened. The rest of the run's cost goes there
    #: when the run closes with its whole output already on the shelf.
    layer_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('stock_valuation_layers.id', ondelete='SET NULL'),
        nullable=True,
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id'),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )


class ProductionOrderLine(Base):
    """What a run consumed of one ingredient, snapshotted at completion.

    ``source_storage_location_id`` is where most of the quantity came from; the
    full breakdown is in ``stock_moves`` (reference_type='maker_production').
    """

    __tablename__ = 'maker_production_order_lines'
    __table_args__ = (Index('ix_prod_line_order', 'production_order_id'),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    production_order_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('maker_production_orders.id', ondelete='CASCADE'),
        nullable=False,
    )
    child_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id'),
        nullable=False,
    )
    consumed_qty: Mapped[Decimal] = mapped_column(Numeric(12, 4), nullable=False)
    unit: Mapped[str] = mapped_column(String(8), nullable=False)
    source_storage_location_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('storage_locations.id'),
        nullable=True,
    )
    #: The name the API and the contract DTOs give this column.
    source_location_id: Mapped[uuid.UUID | None] = synonym('source_storage_location_id')
    unit_cost_snapshot: Mapped[Decimal | None] = mapped_column(
        Numeric(PRICE_MAX_DIGITS, PRICE_SCALE)
    )
    cost_source: Mapped[str | None] = mapped_column(String(16))
    #: The formula's standard quantity for this ingredient on the planned run,
    #: and the estimated rate it was priced at when the run closed.
    estimated_qty: Mapped[Decimal | None] = mapped_column(Numeric(12, 4))
    estimated_unit_cost_snapshot: Mapped[Decimal | None] = mapped_column(
        Numeric(PRICE_MAX_DIGITS, PRICE_SCALE)
    )
    # The part of ``consumed_qty`` the records did not hold, in the same unit, on
    # a run recorded after the fact: the ingredient is due a count. NULL when the
    # run drew everything it consumed.
    shortfall_qty: Mapped[Decimal | None] = mapped_column(Numeric(12, 4))


class MakerIngredientPrice(Base):
    """A price typed once for an ingredient the records do not price.

    The organization's own fallback for a product with no cost layer and no
    supplier quote; the estimate asks it last. One per product, never per
    formula: two formulas that share an ingredient share its price.

    It is not on ``product_templates`` because a product can be a global
    catalogue row shared by every organization.
    """

    __tablename__ = 'maker_ingredient_prices'
    __table_args__ = (
        UniqueConstraint(
            'organization_id',
            'product_template_id',
            name='uq_maker_price_org_template',
        ),
        Index('ix_maker_price_org', 'organization_id'),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
    )
    product_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE'),
        nullable=False,
    )
    #: Per stock unit, in the organization's money, like the layers and the
    #: supplier prices.
    unit_price: Mapped[Decimal] = mapped_column(
        Numeric(PRICE_MAX_DIGITS, PRICE_SCALE), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        onupdate=utc_now,
    )


class MakerLabelFacts(Base):
    """What a product's label says of it, in one organization.

    A made product's ingredient list and allergens are computed from its recipe
    out of these facts on each ingredient (``labelling.py``). One row per
    product and organization, because a product can be a catalogue row shared by
    every organization.
    """

    __tablename__ = 'maker_label_facts'
    __table_args__ = (
        UniqueConstraint(
            'organization_id',
            'product_template_id',
            name='uq_maker_label_facts_org_template',
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
    )
    product_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE'),
        nullable=False,
    )
    #: The product's name in an ingredient list (a legal food name, an INCI
    #: name); None reads the product's own name.
    label_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    #: The allergen keys a person confirmed. None: nobody has checked, which is
    #: not an empty list (checked, none).
    allergens: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    #: Allergens the product may carry by cross-contact ("may contain").
    may_contain: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        onupdate=utc_now,
    )


class ProductionAttachment(Base):
    """A photo or a file filed under a production run."""

    __tablename__ = 'maker_production_attachments'
    __table_args__ = (
        Index(
            'ix_maker_attachment_order',
            'organization_id',
            'production_order_id',
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
    )
    production_order_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('maker_production_orders.id', ondelete='CASCADE'),
        nullable=False,
    )
    #: Relative to the organization's ``maker`` folder: ``<order>/<uuid>.<ext>``.
    file_path: Mapped[str] = mapped_column(String(500), nullable=False)
    original_name: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )


class MakerModuleSettings(Base):
    """Per-organization settings of the maker module, one row each."""

    __tablename__ = 'maker_module_settings'

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        primary_key=True,
    )
    # MARGIN is the sale price minus the cost to make; the other reading, savings
    # against a shop price, is opted into.
    reference_direction: Mapped[str] = mapped_column(
        String(10),
        nullable=False,
        default='MARGIN',
        server_default='MARGIN',
    )
    allow_overproduction: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default='true',
    )
    availability_check_scope: Mapped[str] = mapped_column(
        String(15),
        nullable=False,
        default='GLOBAL',
        server_default='GLOBAL',
    )
    create_on_shortage_strategy: Mapped[str] = mapped_column(
        String(10),
        nullable=False,
        default='WARN',
        server_default='WARN',
    )
    #: What an hour of the organization's own work costs. A formula's labour is
    #: its steps' minutes at this rate. Zero means nobody has named a rate.
    labor_hourly_rate: Mapped[Decimal] = mapped_column(
        Numeric(12, 2),
        nullable=False,
        default=Decimal('0'),
        server_default='0',
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        onupdate=utc_now,
    )
