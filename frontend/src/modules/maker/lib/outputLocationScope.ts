import type { LocationScope } from "@/module-sdk";

/**
 * Where a production run's output may go: what may hold stock, but not a
 * receiving area or the quarantine location. The server refuses those as well.
 */
export const OUTPUT_LOCATION_SCOPE: LocationScope = {
  purpose: "stock",
  excludeHeldBack: true,
};
