import { useMemo } from "react";

import { unitNames } from "../lib/unit";
import { useRentalAssets } from "./useRentals";

/** Unit naming over the whole bookable fleet, shared by every rentals screen. */
export function useUnitNames() {
  const { data, isError } = useRentalAssets("");
  // Without the fleet nobody knows which names are shared.
  const unread = isError && !data;
  return useMemo(() => unitNames(data ?? [], unread), [data, unread]);
}
