import type { FieldDefinition, FieldType } from "@/types";

/**
 * Custom field types and the options rule, mirroring `FieldType` and
 * `_OPTIONS_REQUIRED_TYPES` in `app/schemas/category.py`; a test holds them to
 * it.
 */
export type { FieldType };

/** Types that require a non-empty `options` list. */
export const OPTIONS_REQUIRED_TYPES: ReadonlySet<FieldType> =
  new Set<FieldType>(["select", "multi-select"]);

/** Whether this type is one the reader has to list the choices for. */
export function needsOptions(type: FieldType): boolean {
  return OPTIONS_REQUIRED_TYPES.has(type);
}

/**
 * Fields a reader sees. One with no type is a module's visibility flag for a
 * built-in column: never listed or counted.
 */
export function listedFields(
  fields: readonly FieldDefinition[],
): FieldDefinition[] {
  return fields.filter((f) => f.type && f.label && f.label.trim() !== "");
}
