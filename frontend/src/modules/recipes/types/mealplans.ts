import type { components } from "@/types/api-generated";
import type { WithServerDefaults } from "@/types/request";

/** The slots a plan's day is divided into. */
export type MealSlot = components["schemas"]["MealSlot"];

/** One planned recipe, product or note; `kind` says which. */
export type MealPlanEntry = components["schemas"]["MealPlanEntrySchema"];

/** A meal plan, as `GET /meal-plans/:id` answers. */
export type MealPlan = components["schemas"]["MealPlanSchema"];

export type MealPlanListItem = components["schemas"]["MealPlanListItem"];

export type MealPlanCreate = components["schemas"]["MealPlanCreate"];

export type MealPlanUpdate = components["schemas"]["MealPlanUpdate"];

/** What a caller sends: the conflict flag it leaves out is the server's default (keep the entries, answer 409). */
export type MealPlanUpdateInput = WithServerDefaults<
  MealPlanUpdate,
  "remove_conflicting_entries"
>;

export type MealPlanEntryCreate = components["schemas"]["MealPlanEntryCreate"];

/** What a slot takes: a recipe, a product with its quantity, or a note. */
export type MealPlanAddition = Omit<MealPlanEntryCreate, "date" | "slot">;

export type MealPlanEntryUpdate = components["schemas"]["MealPlanEntryUpdate"];

export type CopyPlanRequest = components["schemas"]["CopyPlanRequest"];

export type CopyPlanResponse = components["schemas"]["CopyPlanResponse"];

export type SuggestedRecipe = components["schemas"]["SuggestedRecipe"];

/** One line the shopping-list generation produced. */
export type GeneratedItem = components["schemas"]["_GeneratedItem"];

export type ShoppingListGenerationResult =
  components["schemas"]["ShoppingListGenerationResult"];

/** One excluded product, as the exclusions list answers. */
export type ShoppingExclusion =
  components["schemas"]["ShoppingExclusionSchema"];

export type ShoppingExclusionCreate =
  components["schemas"]["ShoppingExclusionCreate"];

/** One meal of one plan that holds a recipe — what deleting the recipe empties. */
export type RecipePlannedMeal = components["schemas"]["RecipePlannedMeal"];
