// Ingredient nutrition defaults and unit conversions.
import type { components } from "@/types/api-generated";

/**
 * One default row. Its figures cross the wire as Decimal strings
 * (TECHNICAL_DECISIONS §18): convert them with the formatters, since adding
 * them would concatenate.
 */
export type IngredientDefault =
  components["schemas"]["IngredientDefaultSchema"];

export type IngredientDefaultListResponse =
  components["schemas"]["PaginatedResponse_IngredientDefaultSchema_"];

export type IngredientDefaultLookupResponse =
  components["schemas"]["IngredientDefaultLookupResponse"];

export type IngredientDefaultCreate =
  components["schemas"]["IngredientDefaultCreate"];

export type ImportDefaultsResult =
  components["schemas"]["ImportDefaultsResult"];

/** One conversion; `metric_quantity` crosses the wire as a Decimal string. */
export type UnitConversion = components["schemas"]["UnitConversionSchema"];

export type UnitConversionCreate =
  components["schemas"]["UnitConversionCreate"];

export type UnitConversionUpdate =
  components["schemas"]["UnitConversionUpdate"];
