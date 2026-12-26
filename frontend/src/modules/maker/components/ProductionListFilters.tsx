import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { NativeSelect } from "@/components/ui/NativeSelect";

export interface ProductionFilterFieldsProps {
  sort: string;
  dateFrom: string;
  dateTo: string;
  onSortChange: (value: string) => void;
  onDateFromChange: (value: string) => void;
  onDateToChange: (value: string) => void;
}

interface ProductionListFiltersProps extends ProductionFilterFieldsProps {
  /** Whether anything here differs from the default — drives the reset row. */
  hasActiveFilters: boolean;
  onReset: () => void;
}

/** The orders the batch list can stand in, with their words. */
export function useProductionSorts() {
  const { t } = useTranslation("maker");
  return [
    { value: "newest", label: t("productionList.sort.newest") },
    { value: "oldest", label: t("productionList.sort.oldest") },
    { value: "cost_desc", label: t("productionList.sort.costDesc") },
  ];
}

/** The order and the date range, in the drawer and in a phone's sheet. */
export function ProductionFilterFields({
  sort,
  dateFrom,
  dateTo,
  onSortChange,
  onDateFromChange,
  onDateToChange,
}: ProductionFilterFieldsProps) {
  const { t } = useTranslation("maker");
  const sorts = useProductionSorts();
  return (
    <>
      <div>
        <NativeSelect
          label={t("productionList.sortLabel")}
          value={sort}
          onChange={(e) => onSortChange(e.target.value)}
          data-testid="maker-list-sort"
        >
          {sorts.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div>
        <DateInput
          label={t("productionList.dateFrom")}
          value={dateFrom}
          onChange={onDateFromChange}
          presets={["today", "minus1Week", "minus1Month"]}
        />
      </div>
      <div>
        <DateInput
          label={t("productionList.dateTo")}
          value={dateTo}
          min={dateFrom || undefined}
          onChange={onDateToChange}
          presets={["today", "plus1Week", "plus1Month"]}
        />
      </div>
    </>
  );
}

/**
 * The expandable filter drawer of the production runs list: ordering and a
 * date range, plus a way back to the defaults once any of them is set.
 */
export function ProductionListFilters({
  hasActiveFilters,
  onReset,
  ...fields
}: ProductionListFiltersProps) {
  const { t } = useTranslation("maker");

  return (
    <div
      data-testid="maker-list-filters"
      className="field-row grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3 p-3 sm:p-4 bg-surface-card rounded-xl border border-border animate-in slide-in-from-top-2 duration-200"
    >
      <ProductionFilterFields {...fields} />
      {hasActiveFilters && (
        <div className="sm:col-span-3 flex justify-end">
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<X size={14} />}
            onClick={onReset}
          >
            {t("productionList.resetFilters", {
              defaultValue: "Reset filters",
            })}
          </Button>
        </div>
      )}
    </div>
  );
}
