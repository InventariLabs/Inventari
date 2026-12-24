import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { ListControlBar } from "@/components/ui/ListControlBar";
import { PageActions } from "@/module-sdk";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useDebounce } from "@/module-sdk";
import { useMediaQuery } from "@/module-sdk";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useAllCategories } from "@/modules/shared/hooks/useCategories";
import type {
  InspectionBucket,
  InspectionPlan,
  InspectionTermPage,
} from "@/modules/equipment/api/equipment_inspections";
import { CategoryFilter } from "@/modules/equipment/components/AssetFilterSelects";
import {
  DueTermsView,
  PAGE_SIZE,
} from "@/modules/equipment/components/inspections/DueTermsView";
import { InspectionPlanSheet } from "@/modules/equipment/components/inspections/InspectionPlanSheet";
import { PlansView } from "@/modules/equipment/components/inspections/PlansView";
import {
  useInspectionPlans,
  useInspectionTerms,
} from "@/modules/equipment/hooks/useInspections";

type View = "terms" | "plans";

const BUCKETS: InspectionBucket[] = ["overdue", "soon", "later"];

/** What the list is narrowed to. Any change starts again from the first page. */
function useListState() {
  const [view, setView] = useState<View>("terms");
  const [typed, setTyped] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [bucket, setBucket] = useState<InspectionBucket | undefined>();
  const [skip, setSkip] = useState(0);
  const search = useDebounce(typed.trim(), 300);
  const fromTheTop =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setSkip(0);
    };
  return {
    view,
    setView: fromTheTop(setView),
    typed,
    setTyped: fromTheTop(setTyped),
    search: search || undefined,
    categoryId,
    setCategoryId: fromTheTop(setCategoryId),
    bucket,
    setBucket: fromTheTop(setBucket),
    skip,
    setSkip,
  };
}

/** The chips of the due list, each with how many terms it holds. */
function useBucketChips(
  counts: InspectionTermPage["counts"] | undefined,
  bucket: InspectionBucket | undefined,
  setBucket: (bucket: InspectionBucket | undefined) => void,
) {
  const { t } = useTranslation("equipment");
  const labels = {
    all: t("inspections.chips.all"),
    overdue: t("inspections.overdue"),
    soon: t("inspections.chips.soon"),
    later: t("inspections.chips.later"),
  };
  const chip = (key: "all" | InspectionBucket) => ({
    key,
    label: counts ? `${labels[key]} ${counts[key]}` : labels[key],
    active: key === "all" ? !bucket : bucket === key,
    onToggle: () => setBucket(key === "all" ? undefined : key),
  });
  return [chip("all"), ...BUCKETS.map(chip)];
}

/**
 * The category filter: in the bar on a wide screen, behind the filter button
 * on a phone, where a full-width select would push the list down.
 */
function useCategoryControl(value: string, onChange: (id: string) => void) {
  const phone = useMediaQuery("(max-width: 639px)");
  const [open, setOpen] = useState(false);
  const categories = useAllCategories();
  const select = (
    <CategoryFilter
      value={value}
      onChange={onChange}
      options={categories.data ?? []}
      error={categories.error}
      onRetry={categories.refetch}
    />
  );
  return {
    filterButton: phone
      ? { activeCount: value ? 1 : 0, onClick: () => setOpen((v) => !v) }
      : undefined,
    inBar: phone ? undefined : select,
    below: phone && open ? select : null,
  };
}

export default function InspectionsPage() {
  const { t } = useTranslation("equipment");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("equipment");
  const list = useListState();
  // The plan sheet: a new plan, or the one being edited.
  const [sheet, setSheet] = useState<{ plan?: InspectionPlan } | null>(null);
  const addPlan = () => setSheet({});

  const filter = {
    search: list.search,
    category_id: list.categoryId || undefined,
    limit: PAGE_SIZE,
    offset: list.skip,
  };
  const terms = useInspectionTerms(
    { ...filter, bucket: list.bucket },
    list.view === "terms",
  );
  const plans = useInspectionPlans(filter, list.view === "plans");
  const chips = useBucketChips(terms.data?.counts, list.bucket, list.setBucket);
  const category = useCategoryControl(list.categoryId, list.setCategoryId);
  const narrowed = Boolean(list.search || list.categoryId || list.bucket);

  useEffect(() => {
    setHeader({
      actions: canWrite ? (
        <PageActions
          actions={[
            {
              id: "add-plan",
              label: t("inspections.add_plan"),
              icon: <Plus size={16} />,
              role: "create",
              onSelect: () => setSheet({}),
            },
          ]}
        />
      ) : undefined,
    });
  }, [setHeader, canWrite, t]);

  return (
    <div className="space-y-4">
      <ReadOnlyNotice module="equipment" />
      <ListControlBar
        search={{
          value: list.typed,
          onChange: list.setTyped,
          maxLength: 200,
          placeholder:
            list.view === "terms"
              ? t("inspections.search_terms")
              : t("inspections.search_plans"),
        }}
        primaryTabs={{
          value: list.view,
          onChange: (view) => list.setView(view as View),
          options: [
            { value: "terms", label: t("inspections.terms_tab") },
            { value: "plans", label: t("inspections.plans_tab") },
          ],
        }}
        secondaryFilters={list.view === "terms" ? chips : undefined}
        filterButton={category.filterButton}
        primaryAction={category.inBar}
      />
      {category.below}
      {list.view === "terms" ? (
        <DueTermsView
          // A new narrowing is a new list: nothing stays ticked out of sight.
          key={JSON.stringify([filter, list.bucket])}
          query={terms}
          narrowed={narrowed}
          canWrite={canWrite}
          skip={list.skip}
          onSkip={list.setSkip}
          onAddPlan={addPlan}
        />
      ) : (
        <PlansView
          query={plans}
          narrowed={Boolean(list.search || list.categoryId)}
          canWrite={canWrite}
          skip={list.skip}
          onSkip={list.setSkip}
          onAddPlan={addPlan}
          onEdit={(plan) => setSheet({ plan })}
        />
      )}
      {sheet && (
        <InspectionPlanSheet plan={sheet.plan} onClose={() => setSheet(null)} />
      )}
    </div>
  );
}
