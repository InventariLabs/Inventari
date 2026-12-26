import { getStorageLocationPath, type LocationPathNode } from "./helpers";

/**
 * A location as a picker row: its own name as the title and its path as the
 * caption. A phone clips the end of a long title, and in a path the end is the
 * only part that tells two places apart. The path is rebuilt from
 * `allStorages` when the record carries none.
 */
export function storageLeafOption(
  storage: LocationPathNode & { id: string },
  allStorages?: readonly LocationPathNode[],
): { id: string; name: string; path?: string } {
  const path = getStorageLocationPath(storage, undefined, {}, allStorages);
  return {
    id: storage.id,
    name: storage.name,
    path: path && path !== storage.name ? path : undefined,
  };
}

/**
 * The same row on one line, for a control with no room for a caption (a native
 * `<option>`, a table cell). The name goes first, so clipping takes the path.
 */
export function storageLeafLabel(row: { name: string; path?: string }): string {
  return row.path ? `${row.name} — ${row.path}` : row.name;
}
