import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { formatDate } from "@/utils/helpers";
import type { InspectionTerm } from "@/modules/equipment/api/equipment_inspections";
import { useInspectionTerms } from "@/modules/equipment/hooks/useInspections";
import { addMonths } from "@/modules/equipment/lib/inspectionDates";
import { useTermName } from "./useTermName";

const entryKey = (term: InspectionTerm) => `${term.plan_id}:${term.item_id}`;

/** When each recorded term falls due again, counted from the day it was done. */
function NextDates({
  terms,
  performedAt,
}: {
  terms: readonly InspectionTerm[];
  performedAt: string;
}) {
  const { t } = useTranslation("equipment");
  const { assetAndPlan } = useTermName(terms);
  const next = (term: InspectionTerm) =>
    formatDate(addMonths(performedAt, term.interval_months));

  if (terms.length === 1) {
    return (
      <div
        data-testid="next-due"
        className="flex items-center justify-between gap-3 rounded-xl bg-surface-raised px-4 py-3"
      >
        <div className="min-w-0">
          <p className="text-sm text-on">{t("inspections.next_due")}</p>
          <p className="text-xs text-on-muted">
            {t("inspections.next_due_rule", {
              count: terms[0].interval_months,
            })}
          </p>
        </div>
        <span className="text-base font-semibold text-on tabular-nums">
          {next(terms[0])}
        </span>
      </div>
    );
  }

  return (
    <div
      data-testid="next-due"
      className="rounded-xl bg-surface-raised px-4 py-3"
    >
      <p className="text-sm text-on">{t("inspections.next_dues")}</p>
      <ul className="mt-1 space-y-1">
        {terms.map((term) => (
          <li
            key={entryKey(term)}
            className="flex items-start justify-between gap-3 text-xs"
          >
            <span className="min-w-0 break-words text-on-muted">
              {assetAndPlan(term)}
            </span>
            <span className="shrink-0 font-semibold text-on tabular-nums">
              {next(term)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Notice({ title, hint }: { title: string; hint: string }) {
  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-xl bg-red-50 px-4 py-3"
    >
      <AlertTriangle size={18} className="mt-0.5 shrink-0 text-on-danger" />
      <div className="min-w-0">
        <p className="text-sm font-semibold text-on-danger">{title}</p>
        <p className="mt-0.5 text-xs text-on-secondary">{hint}</p>
      </div>
    </div>
  );
}

/** How many assets a failed result takes out of use that are in use now. */
function leavingUse(terms: readonly InspectionTerm[]): number {
  return new Set(
    terms
      .filter((term) => term.status !== "OUT_OF_USE")
      .map((term) => term.item_id),
  ).size;
}

/**
 * One asset already out of use: it comes back only if no other of its plans
 * stands failed.
 */
function ReturnToUse({ term }: { term: InspectionTerm }) {
  const { t } = useTranslation("equipment");
  const { data } = useInspectionTerms({ item_id: term.item_id, limit: 500 });
  if (!data) return null;
  const other = data.items.find(
    (row) => row.failed && row.plan_id !== term.plan_id,
  );
  return (
    <p role="status" className="text-sm text-on-secondary">
      {other
        ? t("inspections.stays_out", { plan: other.plan_name })
        : t("inspections.returns_to_use")}
    </p>
  );
}

/** What saving will do: the next dates, or the assets it takes out of use. */
export function RecordOutcomeNotes({
  terms,
  failed,
  performedAt,
}: {
  terms: readonly InspectionTerm[];
  failed: boolean;
  performedAt: string;
}) {
  const { t } = useTranslation("equipment");
  if (failed) {
    const count = leavingUse(terms);
    if (count === 0) return null;
    return (
      <Notice
        title={
          terms.length === 1
            ? t("inspections.will_leave_use")
            : t("inspections.assets_will_leave_use", { count })
        }
        hint={t("inspections.comes_back", { count })}
      />
    );
  }
  return (
    <>
      {performedAt && <NextDates terms={terms} performedAt={performedAt} />}
      {terms.length === 1 && terms[0].status === "OUT_OF_USE" && (
        <ReturnToUse term={terms[0]} />
      )}
    </>
  );
}
