import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Item, StorageLocationNode } from "@/types";
import { queryKeys } from "@/hooks/queries/keys";
import { allForbidden } from "@/lib/errors";
import { storagesApi } from "@/lib/api/storages";
import { useItems, type ItemsParams } from "@/modules/inventory/hooks/useItems";
import { productKeyOf } from "@/modules/inventory/lib/packs";
import {
  attentionCount,
  useAttentionCounts,
} from "@/modules/shared/hooks/useAttentionCounts";

/** Why a record is on the overview, most urgent first. */
export type AttentionKind = "expired" | "expiring" | "low";

const KIND_ORDER: readonly AttentionKind[] = ["expired", "expiring", "low"];

/** How far ahead "expiring" looks, in days. */
const EXPIRING_HORIZON_DAYS = 7;

/**
 * Cap per list: the overview names the top few and counts the rest into the bars. A
 * larger set undercounts the bars, never the rows.
 */
const ATTENTION_LIMIT = 100;

export interface AttentionRecord {
  item: Item;
  kind: AttentionKind;
}

/**
 * One row per record, at its most urgent reason, so nothing is counted twice in heading
 * or bar.
 */
export function mergeAttention(
  lists: Record<AttentionKind, readonly Item[]>,
): AttentionRecord[] {
  const seen = new Set<string>();
  const merged: AttentionRecord[] = [];
  for (const kind of KIND_ORDER) {
    for (const item of lists[kind]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push({ item, kind });
    }
  }
  return merged;
}

export interface StorageComposition {
  zoneId: string;
  /** Records (or products) anywhere under the zone — the count shown beside it. */
  count: number;
  segments: { bad: number; warn: number; low: number; ok: number };
}

function collectSubtreeIds(zone: StorageLocationNode, into: Set<string>) {
  into.add(zone.id);
  for (const child of zone.children) collectSubtreeIds(child, into);
}

/** Where a place stands: the name it goes by and the place above it. */
export interface PlaceLink {
  name: string;
  parent_id: string | null;
}

/**
 * Each zone's composition in records: one counts where its location is anywhere below
 * the zone (as `subtree_items_count`); records outside every zone (hidden module
 * locations) count toward none; `ok` is the rest.
 *
 * Zones arrive with only the loaded levels, so deeper records climb `parentOf` to a
 * zone.
 *
 * With `perProduct` a zone counts products: several packs of one count once, at their
 * most urgent reason (`records` come most urgent first).
 */
export function buildStorageComposition(
  zones: readonly StorageLocationNode[],
  records: readonly AttentionRecord[],
  parentOf: ReadonlyMap<string, string | null> = new Map(),
  perProduct = false,
): StorageComposition[] {
  const zoneOf = new Map<string, string>();
  for (const zone of zones) {
    const ids = new Set<string>();
    collectSubtreeIds(zone, ids);
    for (const id of ids) zoneOf.set(id, zone.id);
  }
  const owner = (locationId: string): string | undefined => {
    const seen = new Set<string>();
    let current: string | null | undefined = locationId;
    while (current && !seen.has(current)) {
      const zoneId = zoneOf.get(current);
      if (zoneId) return zoneId;
      seen.add(current);
      current = parentOf.get(current);
    }
    return undefined;
  };
  const segmentsOf = new Map(
    zones.map((zone) => [zone.id, { bad: 0, warn: 0, low: 0, ok: 0 }]),
  );
  const counted = new Set<string>();
  for (const { item, kind } of records) {
    const zoneId = owner(item.location_id) ?? "";
    const segments = segmentsOf.get(zoneId);
    if (!segments) continue;
    if (perProduct) {
      const once = `${zoneId}:${productKeyOf(item)}`;
      if (counted.has(once)) continue;
      counted.add(once);
    }
    if (kind === "expired") segments.bad += 1;
    else if (kind === "expiring") segments.warn += 1;
    else segments.low += 1;
  }
  return zones.map((zone) => {
    const segments = segmentsOf.get(zone.id) ?? {
      bad: 0,
      warn: 0,
      low: 0,
      ok: 0,
    };
    const count = perProduct
      ? (zone.subtree_products_count ?? 0)
      : zone.subtree_items_count;
    segments.ok = Math.max(
      0,
      count - segments.bad - segments.warn - segments.low,
    );
    return { zoneId: zone.id, count, segments };
  });
}

/** The most places one request names (the endpoint's own cap is 200). */
const PLACES_CHUNK = 100;
/** Climbing stops here: a tree this deep is a cycle in the data. */
const MAX_CLIMB = 12;

/**
 * The records' places and their ancestors, read by id (one small request per level)
 * rather than the whole tree. Archived and virtual places included.
 */
function useRecordPlaces(locationIds: readonly string[]) {
  const key = [...new Set(locationIds)].sort().join(",");
  return useQuery({
    queryKey: [...queryKeys.storages.all, "record-places", key],
    queryFn: async () => {
      const places = new Map<string, PlaceLink>();
      let frontier = key ? key.split(",") : [];
      for (let level = 0; level < MAX_CLIMB && frontier.length > 0; level++) {
        const pages = await Promise.all(
          Array.from(
            { length: Math.ceil(frontier.length / PLACES_CHUNK) },
            (_, i) =>
              storagesApi.getPage({
                ids: frontier.slice(i * PLACES_CHUNK, (i + 1) * PLACES_CHUNK),
                usage: "all",
                include_archived: true,
                counts: false,
                limit: PLACES_CHUNK,
              }),
          ),
        );
        const next = new Set<string>();
        for (const row of pages.flatMap((page) => page.items)) {
          places.set(row.id, {
            name: row.name,
            parent_id: row.parent_id ?? null,
          });
          if (row.parent_id && !places.has(row.parent_id)) {
            next.add(row.parent_id);
          }
        }
        frontier = [...next];
      }
      return places;
    },
    enabled: key !== "",
    staleTime: 60_000,
  });
}

interface DashboardAttentionOptions {
  excludeModuleContexts: boolean;
  zones: readonly StorageLocationNode[];
  /** Count products in each zone, as a home's list does; the tree must carry them. */
  perProduct?: boolean;
}

/**
 * The overview's attention counts and per-zone composition: records from three list
 * queries the products screen also answers, counts from the statistics health card's
 * endpoint.
 */
export function useDashboardAttention({
  excludeModuleContexts,
  zones,
  perProduct = false,
}: DashboardAttentionOptions) {
  const base: ItemsParams = {
    exclude_module_contexts: excludeModuleContexts,
    limit: ATTENTION_LIMIT,
    offset: 0,
  };
  const expired = useItems({ ...base, only_expired: true });
  const expiring = useItems({
    ...base,
    expiring_days: EXPIRING_HORIZON_DAYS,
    sort_by: "expiry_date",
    sort_order: "asc",
  });
  const low = useItems({ ...base, only_low_stock: true });

  const records = useMemo(
    () =>
      mergeAttention({
        expired: expired.data?.items ?? [],
        expiring: expiring.data?.items ?? [],
        low: low.data?.items ?? [],
      }),
    [expired.data, expiring.data, low.data],
  );
  const places = useRecordPlaces(records.map(({ item }) => item.location_id));
  const locations = useMemo(
    () => places.data ?? new Map<string, PlaceLink>(),
    [places.data],
  );
  const composition = useMemo(
    () =>
      buildStorageComposition(
        zones,
        records,
        new Map([...locations].map(([id, place]) => [id, place.parent_id])),
        perProduct,
      ),
    [zones, records, locations, perProduct],
  );

  // Counts come from the statistics health card's endpoint (expired + expiring soon +
  // short products; uncapped, low stock per product), so the two screens cannot drift.
  const counts = useAttentionCounts(excludeModuleContexts);
  const count = attentionCount(counts.data);

  const queries = [expired, expiring, low, counts, places];
  // A failed list leaves records out of the tiles, so the card must say it is
  // incomplete.
  const failed =
    expired.isError || expiring.isError || low.isError || counts.isError;
  // Tiles say "in order" for the rest, so mark them only once every read has succeeded.
  const compositionReady = queries.every((q) => !q.isLoading && !q.isError);
  return {
    counts: counts.data,
    count,
    composition: compositionReady ? composition : [],
    isLoading: queries.some((q) => q.isLoading),
    isError: failed,
    /** The first failure, for a notice that tells a refusal from an outage. */
    error: queries.find((q) => q.isError)?.error,
    /** Every failed request was refused: the account may not read this. */
    isForbidden: allForbidden(
      queries.filter((q) => q.isError).map((q) => q.error),
    ),
    refetch: () => {
      for (const q of queries) if (q.isError) void q.refetch();
    },
  };
}
