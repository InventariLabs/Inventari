import { useTranslation } from "react-i18next";
import { CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryFailure } from "@/components/ui/QueryResult";
import LoadingSpinner from "@/components/LoadingSpinner";
import { Pagination } from "@/module-sdk";
import type { InspectionPlan } from "@/modules/equipment/api/equipment_inspections";
import type { useInspectionPlans } from "@/modules/equipment/hooks/useInspections";
import { PlanList } from "./PlanList";
import { PAGE_SIZE } from "./DueTermsView";

/** The plans themselves, to read and to edit. */
export function PlansView({
  query,
  narrowed,
  canWrite,
  skip,
  onSkip,
  onAddPlan,
  onEdit,
}: {
  query: ReturnType<typeof useInspectionPlans>;
  narrowed: boolean;
  canWrite: boolean;
  skip: number;
  onSkip: (skip: number) => void;
  onAddPlan: () => void;
  onEdit: (plan: InspectionPlan) => void;
}) {
  const { t } = useTranslation("equipment");
  const { data } = query;
  if (!data) {
    return query.isError ? (
      <QueryFailure error={query.error} onRetry={() => void query.refetch()} />
    ) : (
      <LoadingSpinner />
    );
  }
  if (data.items.length === 0) {
    return narrowed ? (
      <EmptyState
        variant="compact"
        title={t("inspections.no_matching_plans")}
      />
    ) : (
      <EmptyState
        icon={CalendarClock}
        title={t("inspections.empty_title")}
        description={t("inspections.empty_hint")}
        primaryAction={
          canWrite ? (
            <Button onClick={onAddPlan}>{t("inspections.add_plan")}</Button>
          ) : undefined
        }
      />
    );
  }
  return (
    <>
      <PlanList plans={data.items} canWrite={canWrite} onEdit={onEdit} />
      {data.total > PAGE_SIZE && (
        <Pagination
          skip={skip}
          limit={PAGE_SIZE}
          total={data.total}
          onPrev={() => onSkip(Math.max(0, skip - PAGE_SIZE))}
          onNext={() => onSkip(skip + PAGE_SIZE)}
        />
      )}
    </>
  );
}
