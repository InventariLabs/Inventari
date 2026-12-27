import { useQueries } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { storagesApi } from "@/lib/api/storages";

/** Which of *places* lie below the source, asked of the server without
 * downloading a zone's shelves. */
export async function placesInsideSource(
  places: readonly string[],
  sourceId: string | null | undefined,
): Promise<ReadonlySet<string>> {
  const standing = [...new Set(places.filter((id) => id !== sourceId))];
  if (!sourceId || standing.length === 0) return new Set();
  const found = await storagesApi.getPage({
    under: sourceId,
    ids: standing,
    usage: "all",
    include_archived: true,
    counts: false,
    limit: 200,
  });
  return new Set(found.items.map((place) => place.id));
}

/**
 * Shelves outside the source, and those not answered yet: a waiting one is not
 * in `off`. One question per shelf, so answers stay while another is asked.
 */
export function useShelvesOffSource(
  shelves: readonly string[],
  sourceId: string,
): { off: readonly string[]; waiting: readonly string[] } {
  const asked = sourceId
    ? [...new Set(shelves.filter((shelf) => shelf !== sourceId))]
    : [];
  return useQueries({
    queries: asked.map((shelf) => ({
      queryKey: [...queryKeys.storages.all, "inside", sourceId, shelf],
      queryFn: () => placesInsideSource([shelf], sourceId),
      staleTime: 60_000,
    })),
    combine: (answers) => ({
      off: asked.filter((shelf, i) => answers[i].data?.has(shelf) === false),
      waiting: asked.filter((_shelf, i) => answers[i].isPending),
    }),
  });
}
