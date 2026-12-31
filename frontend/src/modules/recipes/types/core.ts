import type { components } from "@/types/api-generated";
import type { WithServerDefaults } from "@/types/request";

/**
 * One recipe line, as the recipe detail answers. The wire carries its Decimals
 * as strings (TECHNICAL_DECISIONS §18), except the picking suggestions'
 * quantities (`OpenedSuggestion`, `DisambiguationCandidate`), which are numbers
 * on purpose.
 */
export type RecipeIngredient = components["schemas"]["RecipeIngredient"];

export type RecipeIngredientCreate =
  components["schemas"]["RecipeIngredientCreate"];

/** A recipe, as the writes that answer with one give it back. */
export type Recipe = components["schemas"]["Recipe"];

/** A recipe, as `GET /recipes/:id` answers. */
export type RecipeDetail = components["schemas"]["RecipeDetail"];

/** The recipe list row with the availability counts the list computes. */
export type RecipeList = components["schemas"]["RecipeList"];

/** A create payload. The contract mangles the schema's own name. */
export type RecipeCreate =
  components["schemas"]["app__modules__recipes___schemas_recipe__RecipeCreate"];

/** An ingredient as a caller sends it: the picking flag it leaves out is the server's default. */
export type RecipeIngredientCreateInput = WithServerDefaults<
  RecipeIngredientCreate,
  "picking_skip"
>;

/** A recipe as a caller sends it: an unsaid favourite flag is the server's default, and so is an ingredient's picking flag. */
export type RecipeCreateInput = Omit<
  WithServerDefaults<RecipeCreate, "is_favorite">,
  "ingredients"
> & { ingredients?: RecipeIngredientCreateInput[] | null };

export type RecipeUpdate =
  components["schemas"]["app__modules__recipes___schemas_recipe__RecipeUpdate"];

/**
 * One ingredient's availability verdict. `status` and `match_type` keep the
 * schema's types: narrowed to the values food recipes ship with, they would be
 * wrong for other kinds of recipe.
 */
export type IngredientAvailability =
  components["schemas"]["IngredientAvailability"];

export type RecipeAvailability = components["schemas"]["RecipeAvailability"];

/** A product somebody named as standing in for a line's goods. */
export type IngredientSubstitute = components["schemas"]["SubstituteSchema"];

/** One line of an open picking session; the wire types `status` a string. */
export type PickingItem = components["schemas"]["PickingItemSchema"];

export type PickingStartResponse =
  components["schemas"]["PickingStartResponse"];

/**
 * What scanning a code during picking answers. The contract types `status` a
 * plain string; the values are those of the backend's Literal, not copied here.
 */
export type PickingScanResponse = components["schemas"]["PickingScanResponse"];

export type UndoPickResponse = components["schemas"]["UndoPickResponse"];

/** What the cook puts away of a finished cook, and the record it became. */
export type LeftoversRequest = components["schemas"]["LeftoversRequest"];
export type LeftoversResponse = components["schemas"]["LeftoversResponse"];

/** A collection in the sidebar tree. */
export type RecipeCollection = components["schemas"]["RecipeCollectionSchema"];

export type RecipeCollectionCreate =
  components["schemas"]["RecipeCollectionCreate"];
