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

/**
 * Of several terms, the assets that come back into use: every failure standing
 * against them is ticked, and the pass is not dated before it.
 */
function ReturningAssets({
  terms,
  performedAt,
}: {
  terms: readonly InspectionTerm[];
  performedAt: string;
}) {
  const { t } = useTranslation("equipment");
  const { asset } = useTermName(terms);
  const outOfUse = [
    ...new Set(
      terms
        .filter((term) => term.status === "OUT_OF_USE")
        .map((term) => term.item_id),
    ),
  ].sort();
  // A failed term always counts as overdue.
  const { data } = useInspectionTerms(
    { item_id: outOfUse, bucket: "overdue", limit: 500 },
    outOfUse.length > 0,
  );
  if (!data || outOfUse.length === 0) return null;

  // Read from the answer, not from the ticked rows: after a partial save the
  // assets already back have no failure left in it.
  const failures = data.items.filter((row) => row.failed);
  const ticked = new Set(terms.map(entryKey));
  const held = new Set(
    failures
      .filter((row) => !ticked.has(entryKey(row)) || performedAt < row.due_date)
      .map((row) => row.item_id),
  );
  const returning = new Map(
    failures
      .filter((row) => !held.has(row.item_id))
      .map((row) => [row.item_id, asset(row)]),
  );
  if (returning.size === 0) return null;
  return (
    <div
      role="status"
      data-testid="returning-assets"
      className="rounded-xl bg-surface-raised px-4 py-3"
    >
      <p className="text-sm font-semibold text-on">
        {t("inspections.assets_return_to_use", { count: returning.size })}
      </p>
      <ul className="mt-1 space-y-0.5">
        {[...returning].map(([id, name]) => (
          <li key={id} className="break-words text-xs text-on-secondary">
            {name}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What saving will do: the next dates and the assets back in use, or those taken out. */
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
      {performedAt && terms.length > 1 && (
        <ReturningAssets terms={terms} performedAt={performedAt} />
      )}
      {performedAt && <NextDates terms={terms} performedAt={performedAt} />}
      {terms.length === 1 && terms[0].status === "OUT_OF_USE" && (
        <ReturnToUse term={terms[0]} />
      )}
    </>
  );
}
