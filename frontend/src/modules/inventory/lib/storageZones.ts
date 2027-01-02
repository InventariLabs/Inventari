import type { StorageLocationNode } from "@/types";

/**
 * The places an overview names: the children of each top-level location, plus the top
 * level itself when it holds items a card would otherwise hide.
 */
export function computeZones(storageTree: StorageLocationNode[]) {
  return storageTree.flatMap((site) =>
    site.children.length === 0 || site.items_count > 0
      ? [site, ...site.children]
      : site.children,
  );
}
