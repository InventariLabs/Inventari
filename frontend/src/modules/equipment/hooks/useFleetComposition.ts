import type { Category } from "@/types";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";
import { queryKeys } from "@/hooks/queries/keys";
import {
  equipmentAssetsApi,
  type EquipmentAssetItem,
} from "@/modules/equipment/api/equipment_assets";
import {
  getEquipmentMeta,
  isGone,
} from "@/modules/equipment/components/assetUtils";

/**
 * One category's bar, each asset in exactly one part: issued, then in service
 * or out of use, then on the shelf with a warranty about to end. Where it is
 * comes first, so a held asset's ending warranty shows only on the attention
 * card.
 */
export interface FleetSegments {
  warn: number;
  issued: number;
  service: number;
  /** Failed an inspection and waits to pass one. */
  out: number;
  ok: number;
}

export interface FleetCategoryRow {
  /** The category id, or "none" for assets filed under no category. */
  key: string;
  category: Category | null;
  count: number;
  segments: FleetSegments;
}

const UNCATEGORISED = "none";

function segmentOf(
  asset: EquipmentAssetItem,
  warrantyEnding: ReadonlySet<string>,
): keyof FleetSegments | null {
  // The open assignment decides "checked out", as on the dashboard tiles; the
  // status can lag.
  const held = asset.holder_name != null;
  const { status } = getEquipmentMeta(asset);
  if (held) return "issued";
  if (status === "RETIRED" || isGone(asset)) return null;
  if (status === "MAINTENANCE") return "service";
  if (status === "OUT_OF_USE") return "out";
  if (warrantyEnding.has(asset.id)) return "warn";
  return "ok";
}

/**
 * The fleet by category, without retired and gone assets. Largest first, ties
 * by name, uncategorised last. Pure, so it is tested without a server.
 */
export function bucketFleet(
  assets: readonly EquipmentAssetItem[],
  warrantyEnding: ReadonlySet<string>,
): FleetCategoryRow[] {
  const rows = new Map<string, FleetCategoryRow>();
  for (const asset of assets) {
    const segment = segmentOf(asset, warrantyEnding);
    if (!segment) continue;
    const key = asset.category?.id ?? asset.category_id ?? UNCATEGORISED;
    let row = rows.get(key);
    if (!row) {
      row = {
        key,
        category: asset.category ?? null,
        count: 0,
        segments: { warn: 0, issued: 0, service: 0, out: 0, ok: 0 },
      };
      rows.set(key, row);
    }
    row.count += 1;
    row.segments[segment] += 1;
  }
  return [...rows.values()].sort(
    (a, b) =>
      Number(a.key === UNCATEGORISED) - Number(b.key === UNCATEGORISED) ||
      b.count - a.count ||
      (a.category?.name ?? "").localeCompare(b.category?.name ?? ""),
  );
}

/** The most the asset list hands out in one request. */
const FLEET_PAGE = 200;

/** Every page: bars over one page would pass it off as the whole fleet. */
export async function fetchWholeFleet(): Promise<EquipmentAssetItem[]> {
  const byId = new Map<string, EquipmentAssetItem>();
  let offset = 0;
  for (;;) {
    const page = await equipmentAssetsApi.listAssets({
      sort: "name",
      sort_dir: "asc",
      limit: FLEET_PAGE,
      offset,
    });
    for (const asset of page.items) byId.set(asset.id, asset);
    offset += page.items.length;
    if (page.items.length < FLEET_PAGE || offset >= page.total) {
      return [...byId.values()];
    }
  }
}

/** The whole fleet, under the asset-list key every asset write clears. */
export function useFleetAssets() {
  return useModuleQuery("equipment", {
    queryKey: queryKeys.equipment.assets.list({ whole: true }),
    queryFn: fetchWholeFleet,
  });
}
