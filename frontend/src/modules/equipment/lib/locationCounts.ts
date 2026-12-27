import type { StorageLocationSummary } from "@/types";

type Counts = Pick<
  StorageLocationSummary,
  "items_count" | "subtree_items_count" | "total_items_count"
>;

/*
 * Two counts, not to be folded: the headline is the module's own records (the
 * backend narrows the listing to them); delete is refused while any module's
 * record stands here (children are reparented). A missing field falls back to
 * the refusing side.
 */

export const equipmentHere = (loc: Counts) => loc.items_count ?? 0;

export const equipmentSubtree = (loc: Counts) =>
  loc.subtree_items_count ?? loc.items_count ?? 0;

export const recordsBlockingDelete = (loc: Counts) =>
  loc.total_items_count ?? loc.subtree_items_count ?? loc.items_count ?? 0;
