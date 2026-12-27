import { isInVirtualPlace } from "@/modules/shared/lib/storageUsage";
import type { Item, StorageLocationSummary } from "@/types";
import { getStorageLocationPath } from "@/utils/helpers";

/**
 * The meta_data key where the server keeps an emptied record's last shelf: the last
 * unit consumed or discarded files the record under a virtual place.
 */
const EMPTIED_FROM = "emptied_from";

/** The shelf id a used-up record stood on before it was emptied. */
export function emptiedFromId(
  item: Pick<Item, "metadata"> | null | undefined,
): string | null {
  const raw = (item?.metadata as Record<string, unknown> | null | undefined)?.[
    EMPTIED_FROM
  ];
  return typeof raw === "string" && raw.length > 0 ? raw : null;
}

/** The path of the shelf a used-up record stood on, when it is known. */
export function emptiedFromPath(
  item: Pick<Item, "metadata" | "location_id">,
  storages: readonly StorageLocationSummary[] | undefined,
): string | null {
  if (!isInVirtualPlace(item.location_id, storages)) return null;
  const id = emptiedFromId(item);
  if (!id || !storages) return null;
  const shelf = storages.find((place) => place.id === id);
  if (!shelf) return null;
  return getStorageLocationPath(shelf, undefined, undefined, storages) || null;
}
