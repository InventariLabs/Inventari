import { useQueries } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { storagesApi } from "@/lib/api/storages";

/**
 * Which of the places lie below the source.
 *
 * Asked of the server for just those places: a zone's shelves are not
 * downloaded to answer it. A source that is itself a shelf has nothing below
 * it.
 */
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
 * The shelves that are neither the source nor below it, and the ones the
 * server has not answered for yet. A shelf still waiting is not in the first
 * list, so the caller must not read a missing flag as an answer.
 *
 * One question per shelf, so an answer already given stays while another line
 * is being asked about.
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
