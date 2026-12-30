import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Link } from "react-router-dom";

import {
  Button,
  formatDateInZone,
  useOrganizationTimezone,
} from "@/module-sdk";

import type { ConflictDetail, LineCheck } from "../api/rentals";
import { useUnitNames } from "../hooks/useUnitNames";
import { holdText } from "../lib/hold";
import type { LineDraft } from "../lib/shelf";

/** What holds the thing, in one sentence. */
function conflictText(
  t: TFunction<"rentals">,
  timezone: string | undefined,
  conflict: ConflictDetail,
): string {
  if (conflict.kind === "out_of_use") return t("form.outOfUse");
  if (conflict.kind === "maintenance") return t("form.inMaintenance");
  if (conflict.kind === "block") {
    return t("form.blocked", {
      reason: conflict.reason ?? conflict.label,
      date: conflict.ends_at
        ? formatDateInZone(conflict.ends_at, timezone)
        : "",
    });
  }
  if (conflict.kind === "model_booking") {
    return t("form.heldBy", {
      name: conflict.label,
      // i18next pluralises only on a number, and the API sends the count as a
      // string (a conflict's reason is text for the other kinds).
      count: Number(conflict.reason ?? 0),
    });
  }
  // A hold with a start and no end lasts until the return.
  const open = conflict.held_from && !conflict.held_until;
  return holdText(
    t,
    timezone,
    conflict.label,
    conflict.held_from ?? conflict.starts_at,
    open ? null : (conflict.ends_at ?? ""),
  );
}

/** Why a chosen line does not fit the window, and the ways round it. */
export function LineConflict({
  line,
  check,
  onUpdate,
  onMoveWindow,
}: {
  line: LineDraft;
  check: LineCheck;
  onUpdate: (patch: Partial<LineDraft>) => void;
  onMoveWindow: (startsAt: string, endsAt: string) => void;
}) {
  const { t } = useTranslation("rentals");
  const units = useUnitNames();
  const timezone = useOrganizationTimezone();
  const conflicts = check.conflicts ?? [];
  const nearest = check.nearest_window;
  const maxQuantity = check.max_quantity ?? 1;
  // The same unit asked for twice is an error in the form, not a shortage: "Only 0 of 1
  // are free" would explain nothing.
  const duplicateUnit = conflicts.some(
    (conflict) => conflict.kind === "duplicate_unit",
  );
  return (
    <div
      role="alert"
      className="flex flex-col gap-2.5 rounded-lg bg-red-50 p-3"
    >
      <span className="text-sm font-semibold text-on-danger">
        {duplicateUnit
          ? t("form.duplicateUnit")
          : t("form.doesNotFit", {
              available: check.available,
              requested: check.requested,
            })}
      </span>
      <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4 text-xs text-on-danger">
        {conflicts
          .filter((conflict) => conflict.kind !== "duplicate_unit")
          .slice(0, 6)
          .map((conflict, conflictIndex) => {
            // A hold by the register's own status has no end date to name.
            const outOfUse = conflict.kind === "out_of_use";
            const heldByStatus = outOfUse || conflict.kind === "maintenance";
            const unitName = conflict.item_name
              ? units.label(conflict.item_id ?? "", {
                  name: conflict.item_name,
                  serial_number: conflict.item_serial_number,
                })
              : null;
            return (
              <li key={`${conflict.kind}-${conflictIndex}`}>
                {unitName ? `${unitName}: ` : ""}
                {conflictText(t, timezone, conflict)}
                {heldByStatus && conflict.item_id ? (
                  <>
                    {" "}
                    <Link
                      to={`/equipment/${conflict.item_id}?tab=maintenance`}
                      aria-label={
                        outOfUse
                          ? t("form.openInspectionsNamed", {
                              name: unitName ?? conflict.label,
                            })
                          : t("form.openRepairNamed", {
                              name: unitName ?? conflict.label,
                            })
                      }
                      className="font-medium underline underline-offset-2"
                    >
                      {outOfUse
                        ? t("form.openInspections")
                        : t("form.openRepair")}
                    </Link>
                  </>
                ) : null}
              </li>
            );
          })}
      </ul>
      <div className="flex flex-wrap gap-2">
        {line.kind === "model" && (check.max_quantity ?? 0) > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onUpdate({ quantity: maxQuantity })}
          >
            {t("form.reduceTo", { count: maxQuantity })}
          </Button>
        ) : null}
        {nearest ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onMoveWindow(nearest.starts_at, nearest.ends_at)}
          >
            {t("form.moveTo", {
              from: formatDateInZone(nearest.starts_at, timezone, {
                variant: "datetime",
              }),
              to: formatDateInZone(nearest.ends_at, timezone, {
                variant: "datetime",
              }),
            })}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
