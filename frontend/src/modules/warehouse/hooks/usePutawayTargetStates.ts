import { useQueries, useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import {
  putawayCapacityApi,
  putawayOccupancyApi,
  type PutawayCapacityEntry,
  type PutawayLocationSetting,
  type PutawayOccupancy,
} from "@/modules/warehouse/api/putaway";

/**
 * What one target of a putaway rule holds, as the shared fill response states
 * it. Nothing is computed here: it comes from the reads the Locations tab
 * shows, so a target the planner passes over as full does not read as roomy
 * here.
 */
export interface PutawayTargetState {
  /** The rule's product's limit here and the unit it is counted in. */
  limit: { max: string; unit: string | null } | null;
  /** What of the product stands here (the wire's text). */
  used: string | null;
  /** The whole target's fill, from the shared fill response. */
  status: PutawayOccupancy["locations"][number]["status"] | null;
  /** The fill in percent — the sum of every limited product's share. */
  fill: number | null;
  /** How many products hold a share of this target. */
  cappedProducts: number;
  /** A product stands here with no limit of its own and is not counted. */
  unmeasured: boolean;
  /** The target takes one product only. */
  singleProduct: boolean;
  /** How many product limits the target carries. */
  limitCount: number;
}

/**
 * A target with reads still out is absent, not empty: an unread limit is not
 * "no limit", nor an unread fill an empty shelf.
 */

function stateOf(
  locationId: string,
  productTemplateId: string | null,
  capacity: PutawayCapacityEntry[],
  settings: PutawayLocationSetting[],
  occupancy: PutawayOccupancy,
): PutawayTargetState {
  const here = capacity.filter((entry) => entry.location_id === locationId);
  const entry =
    productTemplateId === null
      ? undefined
      : here.find((row) => row.product_template_id === productTemplateId);
  const cell = occupancy.locations.find(
    (row) => row.location_id === locationId,
  );
  const pair = cell?.entries.find(
    (row) => row.product_template_id === productTemplateId,
  );
  return {
    limit: entry
      ? {
          max: String(entry.max_quantity),
          unit: entry.product_unit_symbol ?? null,
        }
      : null,
    used: pair ? String(pair.quantity) : null,
    status: cell?.status ?? null,
    fill: cell?.fill ?? null,
    cappedProducts: cell?.capped_products ?? 0,
    unmeasured: cell?.unmeasured ?? false,
    singleProduct:
      settings.find((setting) => setting.location_id === locationId)
        ?.single_product ?? false,
    limitCount: here.length,
  };
}

/**
 * The state of each listed target whose reads have arrived, by location. All
 * three reads refresh when the settings panel saves.
 */
export function usePutawayTargetStates(
  locationIds: string[],
  productTemplateId: string | null,
): {
  stateByLocation: Map<string, PutawayTargetState>;
  isError: boolean;
  error: unknown;
  refetch: () => void;
} {
  const {
    data: capacity,
    isError: capacityFailed,
    error: capacityError,
    refetch: refetchCapacity,
  } = useQuery({
    queryKey: queryKeys.documents.putawayCapacityAll,
    queryFn: () => putawayCapacityApi.list(),
    enabled: locationIds.length > 0,
  });
  const {
    data: settings,
    isError: settingsFailed,
    error: settingsError,
    refetch: refetchSettings,
  } = useQuery({
    queryKey: queryKeys.documents.putawayCapacitySettings,
    queryFn: () => putawayCapacityApi.listSettings(),
    enabled: locationIds.length > 0,
  });
  const occupancyQueries = useQueries({
    queries: locationIds.map((locationId) => ({
      queryKey: queryKeys.documents.putawayOccupancy(locationId),
      queryFn: () => putawayOccupancyApi.get(locationId),
    })),
  });

  const stateByLocation = new Map<string, PutawayTargetState>();
  if (capacity && settings) {
    locationIds.forEach((locationId, index) => {
      const occupancy = occupancyQueries[index]?.data;
      if (!occupancy) return;
      stateByLocation.set(
        locationId,
        stateOf(locationId, productTemplateId, capacity, settings, occupancy),
      );
    });
  }

  const occupancyFailure = occupancyQueries.find((query) => query.isError);
  return {
    stateByLocation,
    isError: capacityFailed || settingsFailed || occupancyFailure !== undefined,
    error: capacityError ?? settingsError ?? occupancyFailure?.error,
    refetch: () => {
      void refetchCapacity();
      void refetchSettings();
      for (const query of occupancyQueries) void query.refetch();
    },
  };
}
