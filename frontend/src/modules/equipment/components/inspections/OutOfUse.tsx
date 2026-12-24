import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { formatDate } from "@/utils/helpers";
import type { useOutOfUse } from "@/modules/equipment/hooks/useOutOfUse";
import { RecordInspectionSheet } from "./RecordInspectionSheet";

/**
 * Why an asset is out of use and what brings it back, with the form that does.
 * The failed term's due date is the day it failed.
 */
export function OutOfUse({
  failed,
  recording,
  close,
}: ReturnType<typeof useOutOfUse>) {
  const { t } = useTranslation("equipment");
  return (
    <>
      {failed && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 dark:border-red-900/50 dark:bg-red-900/20"
        >
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-on-danger" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-on-danger">
              {t("inspections.out_of_use_since", {
                date: formatDate(failed.due_date),
              })}
            </p>
            <p className="mt-0.5 break-words text-sm text-on-secondary">
              {t("inspections.out_of_use_why", { plan: failed.plan_name })}
            </p>
          </div>
        </div>
      )}
      {recording && (
        <RecordInspectionSheet terms={[recording]} onClose={close} />
      )}
    </>
  );
}
