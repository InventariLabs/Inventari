import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarClock, ClipboardCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryFailure } from "@/components/ui/QueryResult";
import { SelectionToolbar } from "@/module-sdk";
import LoadingSpinner from "@/components/LoadingSpinner";
import { Pagination } from "@/module-sdk";
import type {
  InspectionTerm,
  InspectionTermPage,
} from "@/modules/equipment/api/equipment_inspections";
import type { useInspectionTerms } from "@/modules/equipment/hooks/useInspections";
import { DueTerms } from "./DueTerms";
import { RecordInspectionSheet } from "./RecordInspectionSheet";
import { termKey } from "./termKey";

export const PAGE_SIZE = 50;

/** The ticked rows of the page in hand. */
function useSelection(terms: readonly InspectionTerm[]) {
  const [keys, setKeys] = useState<ReadonlySet<string>>(new Set());
  const chosen = terms.filter((term) => keys.has(termKey(term)));
  const all = terms.length > 0 && chosen.length === terms.length;
  return {
    keys,
    chosen,
    all,
    toggle: (key: string) =>
      setKeys((current) => {
        const next = new Set(current);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    toggleAll: () => setKeys(new Set(all ? [] : terms.map(termKey))),
    clear: () => setKeys(new Set()),
  };
}

function Terms({
  page,
  narrowed,
  canWrite,
  skip,
  onSkip,
  onAddPlan,
}: {
  page: InspectionTermPage;
  /** A search or a filter is on, so an empty list is not an empty register. */
  narrowed: boolean;
  canWrite: boolean;
  skip: number;
  onSkip: (skip: number) => void;
  onAddPlan: () => void;
}) {
  const { t } = useTranslation(["equipment", "common"]);
  const selection = useSelection(page.items);
  const [recording, setRecording] = useState<InspectionTerm[] | null>(null);

  return (
    <>
      {page.items.length === 0 ? (
        narrowed ? (
          <EmptyState
            variant="compact"
            title={t("inspections.no_matching_terms")}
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
        )
      ) : (
        <DueTerms
          terms={page.items}
          canWrite={canWrite}
          selected={selection.keys}
          onToggle={selection.toggle}
          onToggleAll={selection.toggleAll}
          onRecord={(term) => setRecording([term])}
        />
      )}
      {page.total > PAGE_SIZE && (
        <Pagination
          skip={skip}
          limit={PAGE_SIZE}
          total={page.total}
          onPrev={() => onSkip(Math.max(0, skip - PAGE_SIZE))}
          onNext={() => onSkip(skip + PAGE_SIZE)}
        />
      )}
      {canWrite && (
        <SelectionToolbar
          count={selection.chosen.length}
          onClear={selection.clear}
        >
          <Button variant="ghost" size="sm" onClick={selection.toggleAll}>
            {selection.all
              ? t("common:actions.clearSelection")
              : t("actions.select_all")}
          </Button>
          <Button
            size="sm"
            leftIcon={<ClipboardCheck size={14} />}
            onClick={() => setRecording(selection.chosen)}
          >
            {t("inspections.record")}
          </Button>
        </SelectionToolbar>
      )}
      {recording && (
        <RecordInspectionSheet
          terms={recording}
          onClose={(saved) => {
            setRecording(null);
            if (saved) selection.clear();
          }}
        />
      )}
    </>
  );
}

/** The due and overdue list, with recording from a row or from a selection. */
export function DueTermsView({
  query,
  ...props
}: {
  query: ReturnType<typeof useInspectionTerms>;
  narrowed: boolean;
  canWrite: boolean;
  skip: number;
  onSkip: (skip: number) => void;
  onAddPlan: () => void;
}) {
  if (query.data) return <Terms page={query.data} {...props} />;
  if (query.isError) {
    return (
      <QueryFailure error={query.error} onRetry={() => void query.refetch()} />
    );
  }
  return <LoadingSpinner />;
}
