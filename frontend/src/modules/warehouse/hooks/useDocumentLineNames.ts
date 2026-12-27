import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { queryKeys } from "@/hooks/queries/keys";
import type { WarehouseDocument } from "../types";

const NAME_STALE_MS = 5 * 60_000;

/**
 * The document with every line named. An API-created line may carry only
 * `item_id`; its name is read from the item, once per item. Without permission
 * to read items the dash stays, with no toast.
 */
export function useDocumentLineNames(
  doc: WarehouseDocument | undefined,
): WarehouseDocument | undefined {
  const itemIds = useMemo(
    () => [
      ...new Set(
        (doc?.lines ?? []).flatMap((line) =>
          !line.name && line.item_id ? [line.item_id] : [],
        ),
      ),
    ],
    [doc],
  );

  const names = useQueries({
    queries: itemIds.map((itemId) => ({
      queryKey: [...queryKeys.documents.all, "line-item-name", itemId],
      queryFn: async () => {
        const response = await api.get<{ name?: string | null }>(
          `/items/${itemId}`,
        );
        return response.data.name ?? null;
      },
      staleTime: NAME_STALE_MS,
      retry: false,
    })),
    combine: (results) => results.map((result) => result.data ?? null),
  });

  return useMemo(() => {
    if (!doc || itemIds.length === 0) return doc;
    const byItem = new Map(itemIds.map((id, i) => [id, names[i]] as const));
    if (![...byItem.values()].some(Boolean)) return doc;
    return {
      ...doc,
      lines: doc.lines.map((line) =>
        !line.name && line.item_id && byItem.get(line.item_id)
          ? { ...line, name: byItem.get(line.item_id) ?? null }
          : line,
      ),
    };
  }, [doc, itemIds, names]);
}
