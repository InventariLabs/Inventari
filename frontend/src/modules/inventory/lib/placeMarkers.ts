import type { CompositionTone } from "@/components/ui/CompositionBar";
import type { StorageComposition } from "@/modules/inventory/hooks/useDashboardAttention";

/** The causes a place is marked for, never the neutral mass. */
export const MARKERS: ReadonlyArray<{
  key: "bad" | "warn" | "low";
  tone: CompositionTone;
}> = [
  { key: "bad", tone: "danger" },
  { key: "warn", tone: "warning" },
  { key: "low", tone: "info" },
];

export function hasMarkers(segments: StorageComposition["segments"]) {
  return MARKERS.some(({ key }) => segments[key] > 0);
}
