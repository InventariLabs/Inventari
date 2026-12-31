import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryFailure } from "@/components/ui/QueryResult";
import LoadingSpinner from "@/components/LoadingSpinner";
import { Table, TableOrCards, Th } from "@/module-sdk";
import { formatDate } from "@/utils/helpers";
import type { InspectionTerm } from "@/modules/equipment/api/equipment_inspections";
import { useInspectionTerms } from "@/modules/equipment/hooks/useInspections";
import { getCategoryLabel } from "@/modules/equipment/components/assetUtils";
import { DueBadge } from "./DueBadge";
import { InspectionPlanSheet } from "./InspectionPlanSheet";
import { RecordInspectionSheet } from "./RecordInspectionSheet";
import { termKey } from "./termKey";

interface AssetPlansProps {
  item: { id: string; name: string };
  canWrite: boolean;
  /** A retired asset has no terms, so it is offered no new plan. */
  retired: boolean;
}

interface TermListProps {
  terms: readonly InspectionTerm[];
  canWrite: boolean;
  onRecord: (term: InspectionTerm) => void;
}

/** How often a plan comes round, and where the asset has it from. */
function useRule() {
  const { t } = useTranslation("equipment");
  return (term: InspectionTerm) =>
    [
      t("inspections.every_months", { count: term.interval_months }),
      term.plan_category_id
        ? t("inspections.from_category", {
            name: getCategoryLabel(t, {
              code: term.plan_category_code,
              name: term.plan_category_name ?? "",
            }),
          })
        : t("inspections.this_asset_only"),
    ].join(" · ");
}

function PlanTable({ terms, canWrite, onRecord }: TermListProps) {
  const { t } = useTranslation("equipment");
  const rule = useRule();
  return (
    <Card className="overflow-hidden">
      <div className="relative overflow-x-auto">
        <Table caption={t("inspections.asset_plans")} className="min-w-[640px]">
          <thead>
            <tr>
              <Th>{t("inspections.columns.plan")}</Th>
              <Th>{t("inspections.columns.due")}</Th>
              <Th>{t("inspections.columns.performer")}</Th>
              {canWrite && (
                <Th>
                  <span className="sr-only">{t("inspections.record")}</span>
                </Th>
              )}
            </tr>
          </thead>
          <tbody>
            {terms.map((term) => (
              <tr
                key={termKey(term)}
                data-testid="asset-plan"
                className="border-b border-border last:border-0"
              >
                <td className="px-4 py-2">
                  <span className="row-name block font-semibold text-on">
                    {term.plan_name}
                  </span>
                  <span className="block text-xs text-on-muted">
                    {rule(term)}
                  </span>
                </td>
                <td className="px-4 py-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="tabular-nums text-on">
                      {formatDate(term.due_date)}
                    </span>
                    <DueBadge failed={term.failed} daysLeft={term.days_left} />
                  </span>
                </td>
                <td className="px-4 py-2 text-on-secondary">
                  {term.usual_performer ?? "—"}
                </td>
                {canWrite && (
                  <td className="px-4 py-2 text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      className="whitespace-nowrap"
                      onClick={() => onRecord(term)}
                      aria-label={t("inspections.record_named", {
                        name: term.plan_name,
                      })}
                    >
                      {t("inspections.record")}
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </Card>
  );
}

/** The phone list: a row is the way to record its term. */
function PlanCards({ terms, canWrite, onRecord }: TermListProps) {
  const { t } = useTranslation("equipment");
  const rule = useRule();
  const body = (term: InspectionTerm) => (
    <>
      <span className="min-w-0 flex-1">
        <span className="row-name block text-sm font-semibold text-on">
          {term.plan_name}
        </span>
        <span className="block break-words text-xs text-on-muted">
          {formatDate(term.due_date)} · {rule(term)}
        </span>
      </span>
      <span className="shrink-0">
        <DueBadge failed={term.failed} daysLeft={term.days_left} />
      </span>
    </>
  );
  const rowClass =
    "flex min-h-touch w-full items-center gap-3 px-3 py-3 text-left";

  return (
    <Card className="divide-y divide-border overflow-hidden">
      {terms.map((term) =>
        canWrite ? (
          <Button
            key={termKey(term)}
            variant="ghost"
            size="row"
            data-testid="asset-plan"
            className="rounded-none font-normal focus-visible:ring-inset"
            onClick={() => onRecord(term)}
          >
            {body(term)}
            {/* The name is what the row shows, then what a tap does. */}
            <span className="sr-only">{t("inspections.record")}</span>
          </Button>
        ) : (
          <div
            key={termKey(term)}
            data-testid="asset-plan"
            className={rowClass}
          >
            {body(term)}
          </div>
        ),
      )}
    </Card>
  );
}

/** The plans that cover one asset, each with its next due date. */
export function AssetPlans({ item, canWrite, retired }: AssetPlansProps) {
  const { t } = useTranslation("equipment");
  const { data, error, isError, refetch } = useInspectionTerms({
    item_id: item.id,
    limit: 500,
  });
  const [adding, setAdding] = useState(false);
  const [recording, setRecording] = useState<InspectionTerm | null>(null);

  const list = () => {
    if (isError && !data) {
      return <QueryFailure error={error} onRetry={() => void refetch()} />;
    }
    if (!data) return <LoadingSpinner />;
    if (data.items.length === 0) {
      return (
        <EmptyState variant="compact" title={t("inspections.no_asset_plans")} />
      );
    }
    const props = { terms: data.items, canWrite, onRecord: setRecording };
    return (
      <TableOrCards
        table={<PlanTable {...props} />}
        cards={<PlanCards {...props} />}
      />
    );
  };

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm md:text-base font-semibold text-on">
          {t("inspections.asset_plans")}
        </h2>
        {canWrite && !retired && (
          <Button
            size="sm"
            variant="outline"
            leftIcon={<Plus size={16} />}
            onClick={() => setAdding(true)}
          >
            {t("inspections.add_plan")}
          </Button>
        )}
      </div>
      {list()}
      {adding && (
        <InspectionPlanSheet asset={item} onClose={() => setAdding(false)} />
      )}
      {recording && (
        <RecordInspectionSheet
          terms={[recording]}
          onClose={() => setRecording(null)}
        />
      )}
    </section>
  );
}
