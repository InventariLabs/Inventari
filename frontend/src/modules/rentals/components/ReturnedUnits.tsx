import { useTranslation } from "react-i18next";

import type { UnitSchema } from "../api/rentals";
import { useUnitNames } from "../hooks/useUnitNames";
import { CONDITION_KEYS } from "../lib/condition";

/** The units already back, with the condition each came back in. */
export function ReturnedUnits({ units }: { units: UnitSchema[] }) {
  const { t } = useTranslation("rentals");
  const names = useUnitNames();
  if (!units.length) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {units.map((unit) => (
        <li
          key={unit.id}
          data-testid="booking-returned-unit"
          className="rounded-lg border border-border px-3 py-2 text-sm [overflow-wrap:anywhere]"
        >
          {names.label(unit.item_id, { ...unit, name: unit.item_name })}
          <span className="block text-xs text-on-muted">
            {[
              t("detail.alreadyReturned"),
              unit.condition && t(CONDITION_KEYS[unit.condition]),
              unit.note,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </li>
      ))}
    </ul>
  );
}
