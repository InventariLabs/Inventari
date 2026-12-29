import type { TFunction } from "i18next";

import type { Charges } from "../api/rentals";

type Fee = NonNullable<Charges["late_fee"]>;

/**
 * How the fee adds up: the started days times what a day costs. Where a unit came back
 * sooner than the rest, each unit says its own rate and days.
 */
export function lateFeeText(
  t: TFunction<"rentals">,
  late: Fee,
  money: (amount: string | number) => string,
): string {
  if (late.units.every((unit) => unit.days === late.days)) {
    const perDay = late.units.reduce(
      (sum, unit) => sum + Number(unit.per_day),
      0,
    );
    return t("rentals:late.daysTimes", {
      count: late.days,
      perDay: money(perDay),
    });
  }
  const units = late.units
    .map((unit) => {
      const rate = `${unit.name} ${money(unit.per_day)}`;
      return unit.days === late.days ? rate : `${rate} × ${unit.days}`;
    })
    .join(" + ");
  return t("rentals:late.breakdown", { count: late.days, units });
}
