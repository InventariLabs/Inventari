import type { TFunction } from "i18next";

import type { Charges } from "../api/rentals";

type Fee = NonNullable<Charges["late_fee"]>;

/**
 * How the fee adds up: the started days past the end, and each unit's daily rate.
 * A unit back sooner than the rest says its own number of days.
 */
export function lateBreakdown(
  t: TFunction<"rentals">,
  late: Fee,
  money: (amount: string) => string,
): string {
  const units = late.units
    .map((unit) => {
      const rate = `${unit.name} ${money(unit.per_day)}`;
      return unit.days === late.days ? rate : `${rate} × ${unit.days}`;
    })
    .join(" + ");
  return t("rentals:late.breakdown", { count: late.days, units });
}
