import { useMemo } from "react";

import { unitNames } from "../lib/unit";
import { useRentalAssets } from "./useRentals";

/** Unit naming over the whole bookable fleet, shared by every rentals screen. */
export function useUnitNames() {
  const { data } = useRentalAssets("");
  return useMemo(() => unitNames(data ?? []), [data]);
}
