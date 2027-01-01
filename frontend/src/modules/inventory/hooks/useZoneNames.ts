import type { StorageLocationNode } from "@/types";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";

/**
 * The name each drawn place goes by. Two warehouses can each have a "Rack R-1": a name
 * repeated among `all` is told apart by its path.
 */
export function useZoneNames(
  drawn: readonly StorageLocationNode[],
  all: readonly StorageLocationNode[],
) {
  const seen = new Map<string, number>();
  for (const { name } of all) seen.set(name, (seen.get(name) ?? 0) + 1);
  const placeName = useStorageLocationLabels(
    drawn
      .filter((zone) => (seen.get(zone.name) ?? 0) > 1)
      .map((zone) => zone.id),
  );
  return (zone: StorageLocationNode) =>
    placeName(zone.id, zone.name) ?? zone.name;
}
