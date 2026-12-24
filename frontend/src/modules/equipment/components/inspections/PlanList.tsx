import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Monitor, Pencil, Tag } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Table, Th } from "@/module-sdk";
import { TableOrCards } from "@/module-sdk";
import { formatDate } from "@/utils/helpers";
import type { InspectionPlan } from "@/modules/equipment/api/equipment_inspections";
import { getCategoryLabel } from "@/modules/equipment/components/assetUtils";
import { DueBadge } from "./DueBadge";

interface PlanListProps {
  plans: readonly InspectionPlan[];
  canWrite: boolean;
  onEdit: (plan: InspectionPlan) => void;
}

/** What the plan covers: a category and how many assets, or one asset. */
function AppliesTo({ plan }: { plan: InspectionPlan }) {
  const { t } = useTranslation("equipment");
  const Icon = plan.category_id ? Tag : Monitor;
  return (
    <span className="flex min-w-0 items-start gap-2">
      <Icon size={14} className="mt-0.5 shrink-0 text-on-muted" aria-hidden />
      <span className="min-w-0 break-words">
        {plan.category_id ? (
          <>
            {t("inspections.applies_category", {
              name: getCategoryLabel(t, {
                code: plan.category_code,
                name: plan.category_name ?? "",
              }),
            })}
            <span className="text-on-muted">
              {" · "}
              {t("inspections.asset_count", { count: plan.asset_count })}
            </span>
          </>
        ) : (
          <>
            {t("inspections.applies_asset", { name: plan.item_name })}
            {plan.item_serial_number && (
              <span className="ml-2 font-mono text-xs text-on-muted">
                {plan.item_serial_number}
              </span>
            )}
          </>
        )}
      </span>
    </span>
  );
}

function NextDue({ plan }: { plan: InspectionPlan }) {
  if (!plan.next_due_date) return <span className="text-on-muted">—</span>;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="tabular-nums text-on">
        {formatDate(plan.next_due_date)}
      </span>
      <DueBadge
        brief
        failed={plan.next_failed}
        daysLeft={plan.next_days_left ?? 0}
      />
    </span>
  );
}

function Reminder({ plan: { reminder_days: days } }: { plan: InspectionPlan }) {
  const { t } = useTranslation("equipment");
  return <>{t("inspections.days_before", { count: days })}</>;
}

function PlanTable({ plans, canWrite, onEdit }: PlanListProps) {
  const { t } = useTranslation(["equipment", "common"]);
  return (
    <Card className="overflow-hidden">
      <div className="relative overflow-x-auto">
        <Table caption={t("inspections.plans_tab")} className="min-w-[860px]">
          <thead>
            <tr>
              <Th>{t("inspections.columns.plan")}</Th>
              <Th>{t("inspections.applies_to")}</Th>
              <Th>{t("inspections.every")}</Th>
              <Th>{t("inspections.columns.reminder")}</Th>
              <Th>{t("inspections.columns.performer")}</Th>
              <Th sort="asc">{t("inspections.columns.next_due")}</Th>
              {canWrite && (
                <Th>
                  <span className="sr-only">{t("inspections.edit_plan")}</span>
                </Th>
              )}
            </tr>
          </thead>
          <tbody>
            {plans.map((plan) => (
              <tr
                key={plan.id}
                className="border-b border-border last:border-0 hover:bg-surface-muted"
              >
                <td className="row-name px-4 py-2 font-semibold text-on">
                  {plan.name}
                </td>
                <td className="px-4 py-2 text-on">
                  <AppliesTo plan={plan} />
                </td>
                <td className="whitespace-nowrap px-4 py-2 text-on">
                  {t("inspections.every_months", {
                    count: plan.interval_months,
                  })}
                </td>
                <td className="px-4 py-2 text-on-secondary">
                  <Reminder plan={plan} />
                </td>
                <td className="px-4 py-2 text-on-secondary">
                  {plan.usual_performer ?? "—"}
                </td>
                <td className="px-4 py-2">
                  <NextDue plan={plan} />
                </td>
                {canWrite && (
                  <td className="px-4 py-2 text-right">
                    <Button
                      variant="ghost"
                      size="iconSm"
                      onClick={() => onEdit(plan)}
                      aria-label={t("common:a11y.editNamed", {
                        name: plan.name,
                      })}
                      className="text-on-muted hover:text-on"
                    >
                      <Pencil size={14} />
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

function PlanCards({ plans, canWrite, onEdit }: PlanListProps) {
  const { t } = useTranslation(["equipment", "common"]);
  return (
    <Card className="divide-y divide-border overflow-hidden">
      {plans.map((plan) => (
        <div
          key={plan.id}
          data-testid="inspection-plan-card"
          className="flex items-start gap-2 p-3"
        >
          <div className="min-w-0 flex-1 space-y-1 text-xs text-on-muted">
            {plan.item_id ? (
              <Link
                to={`/equipment/${plan.item_id}?tab=maintenance`}
                className="row-name block text-sm font-semibold text-on"
              >
                {plan.name}
              </Link>
            ) : (
              <p className="row-name text-sm font-semibold text-on">
                {plan.name}
              </p>
            )}
            <AppliesTo plan={plan} />
            <p>
              {t("inspections.every_months", { count: plan.interval_months })}
            </p>
            <NextDue plan={plan} />
          </div>
          {canWrite && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onEdit(plan)}
              aria-label={t("common:a11y.editNamed", { name: plan.name })}
              className="shrink-0 text-on-muted"
            >
              <Pencil size={16} />
            </Button>
          )}
        </div>
      ))}
    </Card>
  );
}

/** Every plan, the one due soonest first. */
export function PlanList(props: PlanListProps) {
  return (
    <TableOrCards
      below="lg"
      table={<PlanTable {...props} />}
      cards={<PlanCards {...props} />}
    />
  );
}
