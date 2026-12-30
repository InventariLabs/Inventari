/**
 * Where a movement's source lives, when the app has a page for it, so the SOURCE column
 * leads to *which* stock take or document caused it. Not every kind has a page; the map
 * is exhaustive over `StockMoveReferenceType` and `moveSourceVocabulary.test.ts` holds
 * it to that.
 */

import { useModules } from "@/contexts/ModulesContext";

/** A page for one movement's source, and the module that has to be on for it. */
export interface MoveSourceTarget {
  path: string;
  /** Undefined for a page the Core always serves. */
  module?: string;
}

type Destination = ((id: string) => MoveSourceTarget) | null;

/** Exhaustive over `StockMoveReferenceType` — `null` means "no page for it". */
export const MOVE_SOURCE_DESTINATIONS: Record<string, Destination> = {
  document: (id) => ({
    path: `/warehouse/documents/${id}`,
    module: "warehouse",
  }),
  item: (id) => ({ path: `/inventory/items/${id}` }),
  // A hand correction: the record shows what moved.
  correction: (id) => ({ path: `/inventory/items/${id}` }),
  import: (id) => ({ path: `/inventory/items/${id}` }),
  // The record deleted or restored; a deleted one says it is archived.
  item_deletion: (id) => ({ path: `/inventory/items/${id}` }),
  item_restore: (id) => ({ path: `/inventory/items/${id}` }),
  adjustment: (id) => ({ path: `/inventory/stock-takes/${id}/report` }),
  maker_production: (id) => ({
    path: `/maker/production/${id}`,
    module: "maker",
  }),
  // No screen opens one picking session.
  recipe_picking: null,
  // The id is a meal's, and no screen opens one.
  meal_plan: null,
  // ItemHistory backfill ids; nothing renders them.
  item_history: null,
  // Posted by a migration, so nothing to open.
  opening_balance: null,
  // A location moved with its stock: the row names both paths, and no screen opens one
  // relocation.
  location_relocation: null,
};

/**
 * The source's page, or `null` for a kind with no page, no reference, or a kind this
 * build does not know. `useMoveSourceLink` also checks the module is on.
 */
function moveSourceTarget(
  referenceType: string | null | undefined,
  referenceId: string | null | undefined,
): MoveSourceTarget | null {
  if (!referenceType || !referenceId) return null;
  const destination = MOVE_SOURCE_DESTINATIONS[referenceType];
  return destination ? destination(referenceId) : null;
}

/**
 * Href for a movement's source, or `null` (also when its module is off). Shared by the
 * table and card list so they answer alike.
 */
export function useMoveSourceLink(): (move: {
  reference_type?: string | null;
  reference_id?: string | null;
}) => string | null {
  const { isModuleEnabled } = useModules();
  return (move) => {
    const target = moveSourceTarget(move.reference_type, move.reference_id);
    if (!target) return null;
    // A badge beats a link to the "module switched off" wall.
    if (target.module && !isModuleEnabled(target.module)) return null;
    return target.path;
  };
}
