import { useState } from "react";
import { useItemSearch } from "@/modules/inventory/moduleApi";
import type { Item } from "@/types";

/**
 * This count's hits first, the rest of the organization after. The place's hits
 * come from a search scoped to it, as the organization's page is cut off.
 */
function splitByPlace(
  hereHits: Item[],
  orgHits: Item[],
  hereItemIds: Set<string>,
): [Item[], Item[]] {
  const here = [...hereHits];
  const seen = new Set(here.map((item) => item.id));
  const elsewhere: Item[] = [];
  for (const item of orgHits) {
    if (seen.has(item.id)) continue;
    if (hereItemIds.has(item.id)) {
      here.push(item);
    } else {
      elsewhere.push(item);
    }
    seen.add(item.id);
  }
  return [here, elsewhere];
}

/**
 * The counting screen's search box and its hits. The counted place is searched
 * on its own (the organization's page is cut by creation date). A failed half
 * reads as a failed search, never as "nothing here".
 */
export function useCountSearch(
  locationId: string | undefined,
  listedItemIds: Set<string>,
  locationItems: Item[],
) {
  const [searchQuery, setSearchQuery] = useState("");
  // "Here": the count's list plus everything in the counted place and below.
  const hereItemIds = new Set(listedItemIds);
  for (const item of locationItems) hereItemIds.add(item.id);
  const {
    data: hereResults,
    isError: hereFailed,
    isFetching: hereFetching,
  } = useItemSearch(searchQuery, locationId);
  const {
    data: orgResults,
    isError: orgFailed,
    isFetching: orgFetching,
  } = useItemSearch(searchQuery);
  const [searchHere, searchElsewhere] = splitByPlace(
    hereResults?.items ?? [],
    orgResults?.items ?? [],
    hereItemIds,
  );
  // Both halves answered, so empty is a miss.
  const settled =
    hereResults !== undefined &&
    orgResults !== undefined &&
    !hereFetching &&
    !orgFetching;
  const missed = settled && searchHere.length + searchElsewhere.length === 0;
  const searchNote: "failed" | "missed" | null =
    hereFailed || orgFailed ? "failed" : missed ? "missed" : null;

  return {
    searchQuery,
    setSearchQuery,
    searchHere,
    searchElsewhere,
    searchNote,
  };
}
