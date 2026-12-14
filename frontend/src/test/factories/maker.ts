import type {
  BomLine,
  IngredientBatchPlan,
  MakerRecipe,
  ProductionOrder,
} from "@/modules/maker/types/maker";

type OrderLine = NonNullable<ProductionOrder["lines"]>[number];

/** A production run as the order read answers it: a draft of ten units. */
export function productionOrder(
  overrides: Partial<ProductionOrder> = {},
): ProductionOrder {
  return {
    id: "ord-1",
    organization_id: "org-1",
    output_template_id: "tpl-output",
    planned_qty: "10",
    overproduced: false,
    output_location_id: "loc-1",
    status: "DRAFT",
    total_cost: null,
    production_date: null,
    notes: null,
    created_by: "user-1",
    completed_by: null,
    created_at: "2026-11-29T08:00:00Z",
    completed_at: null,
    planned_is_estimate: false,
    uncosted_ingredients: 0,
    good_batch: false,
    consumption_rule: "WARN",
    ...overrides,
  };
}

/** One ingredient line of a run that has taken its ingredients. */
export function productionOrderLine(
  overrides: Partial<OrderLine> = {},
): OrderLine {
  return {
    id: "line-1",
    production_order_id: "ord-1",
    child_template_id: "tpl-ingredient",
    consumed_qty: "1",
    unit: "kg",
    source_location_id: null,
    unit_cost_snapshot: null,
    cost_source: null,
    ...overrides,
  };
}

/** One line of a BOM as a line write answers it. */
export function bomLine(overrides: Partial<BomLine> = {}): BomLine {
  return {
    id: "bom-1",
    organization_id: "org-1",
    recipe_id: "rec-1",
    parent_template_id: "tpl-output",
    child_template_id: "tpl-ingredient",
    qty_per_batch: "1",
    unit: "kg",
    yield_loss_pct: "0",
    make_fresh: false,
    typed_unit_price_in_use: false,
    unit_mismatch: false,
    notes: null,
    created_at: "2026-11-29T08:00:00Z",
    updated_at: "2026-11-29T08:00:00Z",
    ...overrides,
  };
}

/** A BOM as its detail read answers it, warning on different quantities. */
export function makerRecipe(overrides: Partial<MakerRecipe> = {}): MakerRecipe {
  return {
    id: "rec-1",
    organization_id: "org-1",
    output_template_id: "tpl-output",
    name: "Recipe",
    batch_yield_qty: "1",
    batch_yield_uom_id: null,
    process_steps: null,
    reference_price: null,
    consumption_rule: "WARN",
    is_default: true,
    source_recipe_id: null,
    source_snapshot_at: null,
    created_at: "2026-11-29T08:00:00Z",
    updated_at: "2026-11-29T08:00:00Z",
    ...overrides,
  };
}

/** One ingredient of a run's batch plan, with nothing kept in batches. */
export function ingredientBatchPlan(
  overrides: Partial<IngredientBatchPlan> = {},
): IngredientBatchPlan {
  return {
    template_id: "tpl-ingredient",
    template_name: "Ingredient",
    uom_symbol: "kg",
    needed: "1",
    removal_strategy: "FIFO",
    plan: [],
    batches: [],
    ...overrides,
  };
}
