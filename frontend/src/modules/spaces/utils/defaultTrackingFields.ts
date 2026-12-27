/**
 * Default toggleable tracking fields of a new location: none on purpose. The wizard
 * shows name, quantity and unit as always on and the user opts into the rest in step 3.
 * Vertical fields such as freeze_date come from the item's category, never from a name
 * like "Freezer".
 */

import type { NeutralBaseFieldKey } from "./neutralBaseFields";

const EMPTY: readonly NeutralBaseFieldKey[] = Object.freeze([]);

export function defaultTrackingFieldsForLocation(
  _name: string,
): readonly NeutralBaseFieldKey[] {
  void _name;
  return EMPTY;
}
