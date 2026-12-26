import type { components } from "@/types/api-generated";
import type { WithServerDefaults } from "@/types/request";
import type { ProductOption } from "@/modules/maker/api/products";

export type BomLine = components["schemas"]["BoMLineRead"];
export type MissingIngredient = components["schemas"]["MissingIngredient"];

export type BomMoveRequest = components["schemas"]["BomMoveRequest"];

export type BomTreeNode = components["schemas"]["BomTreeNode"];

export type BomTreeResponse = components["schemas"]["BomTreeResponse"];

export type ProductionStatus =
  "DRAFT" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED" | "REVERSED";

export type ProductionOrderLine =
  components["schemas"]["ProductionOrderLineRead"];

/**
 * A stock move of a production run, as the maker module serves it: the core
 * StockMove identifiers plus the names needed to render them.
 */
export type StockMove = components["schemas"]["ProductionStockMoveRead"];

export type ProductionOrder = components["schemas"]["ProductionOrderRead"];

export type ProductionOrderCreate =
  components["schemas"]["ProductionOrderCreate"];

/** How a run's output is estimated from what went in. */
export type EstimateMethod = components["schemas"]["EstimateRead"]["method"];
export type EstimateRequest = components["schemas"]["EstimateRequest"];
export type EstimateRead = components["schemas"]["EstimateRead"];
export type EstimateIngredient =
  components["schemas"]["EstimateIngredientRead"];
export type ClassShare = components["schemas"]["ClassShare"];
export type IngredientRunInput = components["schemas"]["IngredientRunInput"];
export type RunIngredient = components["schemas"]["RunIngredientRead"];
export type RecipeYields = components["schemas"]["RecipeYields"];

export type ProductionOrderUpdate =
  components["schemas"]["ProductionOrderUpdate"];

export type ProductionOrderCancel =
  components["schemas"]["ProductionOrderCancel"];

export type ProductionOrderComplete =
  components["schemas"]["ProductionOrderComplete"];

export type ProductionOrderStart =
  components["schemas"]["ProductionOrderStart"];

export type ProductionOrderFinish =
  components["schemas"]["ProductionOrderFinish"];

export type ProductionPortionCreate =
  components["schemas"]["ProductionPortionCreate"];

/** A run already made, with the best-before and the ingredient batches its
 * closing decides. */
export type ProductionMadeCreate =
  components["schemas"]["ProductionMadeCreate"];

/** One batch an ingredient is taken from, and how much — the person's choice. */
export type IngredientLotChoice = components["schemas"]["IngredientLotChoice"];

/** What one ingredient really used, in its stock unit, as a closing states it. */
export type UsedIngredient = components["schemas"]["UsedIngredient"];

/** A recipe's rule for closing a run with other ingredient quantities. */
export type ConsumptionRule =
  components["schemas"]["RecipeRead"]["consumption_rule"];

/** Per ingredient: what the run needs, the draw it makes, the batches on offer. */
export type IngredientBatchPlan = components["schemas"]["IngredientBatchPlan"];

export type IngredientBatchPlanResponse =
  components["schemas"]["IngredientBatchPlanResponse"];

/** The printed batch record of a completed run. */
export type BatchRecord = components["schemas"]["BatchRecordRead"];

/** A photo or a file filed under a run. */
export type ProductionAttachment =
  components["schemas"]["ProductionAttachmentRead"];

/** The run's output batch after a hold or a release. */
export type OutputBatch = components["schemas"]["OutputBatchRead"];

/** One batch a run's output was filed under, as it stands now. */
export type RunBatch = components["schemas"]["RunBatchRead"];

/** What a product's card says for its label, and what its recipe adds. */
export type LabelFacts = components["schemas"]["LabelFactsRead"];
/** How one record of a product is filed: its category and its place. */
export type LabelFiling = components["schemas"]["LabelFiling"];
export type LabelFactsUpdate = components["schemas"]["LabelFactsUpdate"];

/** A made product's label as one recipe computes it. */
export type RecipeLabel = components["schemas"]["RecipeLabelRead"];
export type LabelIngredient = components["schemas"]["LabelIngredient"];
export type LabelUnchecked = components["schemas"]["LabelUnchecked"];
export type LabelAllergen = components["schemas"]["LabelAllergen"];
export type LabelNutrition = components["schemas"]["LabelNutrition"];

export type ProductionOrderListResponse =
  components["schemas"]["ProductionOrderListResponse"];

/** One month of the aggregated financial result (dashboard widget). */
export type MonthlyResultItem = components["schemas"]["MonthlyResultItem"];

/** One shelf a planned draw would take from, and how much of it — the
 * same plan completion draws by, read before anything leaves stock. */
export type PlannedDraw = components["schemas"]["CostBreakdownPlannedDraw"];

export type CostBreakdownEntry = components["schemas"]["CostBreakdownEntry"];

export type CostBreakdownResponse =
  components["schemas"]["CostBreakdownResponse"];
/** What the production sheet records: a run already made, or one planned. */
export type ProductionMode = "made" | "planned";

/** What the form asks the preview: the run, plus what it really used. */
export type ProductionPreviewInput =
  components["schemas"]["ProductionPreviewRequest"];

/** The preview plus need / have / short per ingredient and the cost per unit. */
export type ProductionPreviewResponse =
  components["schemas"]["ProductionPreviewResponse"];
export type ShortageShoppingListResponse =
  components["schemas"]["ShortageShoppingListResponse"];

/** How far the shelf covers a planned run once the runs before it took theirs. */
export type PlanCoverage = NonNullable<ProductionOrder["coverage"]>;

/** The combined needs of the planned runs of a period, or of one run. */
export type NeedsView = components["schemas"]["NeedsRead"];
export type NeedRow = components["schemas"]["NeedRowRead"];
/** Which runs a needs request is about: one run, or the runs of a period. */
export type NeedsScope = components["schemas"]["NeedsScope"];
export type OrderMissingResult = components["schemas"]["OrderMissingRead"];
export type PlanIntermediatesResult =
  components["schemas"]["PlanIntermediatesRead"];
export type ComingDemandPage =
  components["schemas"]["PaginatedResponse_ComingDemandRead_"];

// ---------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------

export type MakerRecipe = components["schemas"]["RecipeRead"];

export type RecipeCostLine = components["schemas"]["RecipeCostLineRead"];

export type RecipeCostLineKind = "LABOR" | "PACKAGING" | "OVERHEAD" | "OTHER";

export type RecipeCostLineCreate =
  components["schemas"]["RecipeCostLineCreate"];

export type RecipeCostLineUpdate =
  components["schemas"]["RecipeCostLineUpdate"];

export type RecipeCreate =
  components["schemas"]["app__modules__maker___schemas_recipes__RecipeCreate"];

export type RecipeUpdate =
  components["schemas"]["app__modules__maker___schemas_recipes__RecipeUpdate"];

export type RecipeCatalogItem = components["schemas"]["RecipeCatalogItem"];

export type RecipeCatalogResponse =
  components["schemas"]["RecipeCatalogResponse"];

export type ShortagePurchaseOrderResponse =
  components["schemas"]["ShortagePurchaseOrderResponse"];

export type MakerSettings = components["schemas"]["MakerSettingsRead"];
export type ReferenceDirection = MakerSettings["reference_direction"];
export type AvailabilityCheckScope = MakerSettings["availability_check_scope"];
export type CreateOnShortageStrategy =
  MakerSettings["create_on_shortage_strategy"];

export type MakerSettingsUpdate = components["schemas"]["MakerSettingsUpdate"];

// ---------------------------------------------------------------------------
// Availability
// ---------------------------------------------------------------------------

export type AvailabilityResponse =
  components["schemas"]["AvailabilityResponse"];

/** One shortage entry in a 422 shortage_blocked / shortage_warning payload. */
export type ShortageEntry = components["schemas"]["ShortageItemRead"];

/**
 * Router state the recipe catalog accepts: an entry point elsewhere in the
 * app (item edit modal) sends a product that has no formula yet, and the
 * new recipe page opens with it already chosen.
 */
export interface RecipeCatalogLocationState {
  createRecipeFor?: ProductOption;
}

/**
 * What a caller sends for the three bodies whose server defaults the contract
 * marks as required: a field it leaves out is the server's default.
 */
export type RecipeCostLineCreateInput = WithServerDefaults<
  RecipeCostLineCreate,
  "sort_order"
>;
export type RecipeCreateInput = WithServerDefaults<
  RecipeCreate,
  "batch_yield_qty" | "is_default"
>;
export type ProductionOrderCreateInput = WithServerDefaults<
  ProductionOrderCreate,
  "confirm_shortage"
>;
export type ProductionMadeCreateInput = WithServerDefaults<
  ProductionMadeCreate,
  "confirm_shortage"
>;
