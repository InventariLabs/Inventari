import type { StorageLocationSummary } from "@/types";

type Counts = Pick<
  StorageLocationSummary,
  "items_count" | "subtree_items_count" | "total_items_count"
>;

/*
 * Two questions live on a location, and folding them into one number would
 * count the organization's groceries under an IT screen's title. The headline
 * count is the module's own: the backend narrows the listing's counts to it.
 * Delete answers to a different number: the server refuses while any module's
 * record stands HERE, and only here, because children are reparented on delete.
 * The fallback chains keep a payload without a field on the refusing side.
 */

export const equipmentHere = (loc: Counts) => loc.items_count ?? 0;

export const equipmentSubtree = (loc: Counts) =>
  loc.subtree_items_count ?? loc.items_count ?? 0;

export const recordsBlockingDelete = (loc: Counts) =>
  loc.total_items_count ?? loc.subtree_items_count ?? loc.items_count ?? 0;
