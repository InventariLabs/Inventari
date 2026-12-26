import { useTranslation } from "react-i18next";
import { PhoneListTop, Switch } from "@/module-sdk";
import { NativeSelect } from "@/components/ui/NativeSelect";
import type { useDocumentHistory } from "@/modules/warehouse/hooks/useDocumentHistory";

/** The search of History on a phone, and one sheet with its filters. */
export function HistoryPhoneTop({
  history,
  kinds,
}: {
  history: ReturnType<typeof useDocumentHistory>;
  /** The kinds of action the list narrows to, named. */
  kinds: { value: string; label: string }[];
}) {
  const { t } = useTranslation(["warehouse", "common"]);
  const switches = [
    {
      key: "planned",
      label: t("history.plannedFilter"),
      active: history.planned,
      onToggle: history.togglePlanned,
    },
    ...history.moduleFilters,
  ];
  return (
    <PhoneListTop
      search={{
        value: history.search,
        onChange: history.setSearch,
        placeholder: t("history.searchPlaceholder"),
      }}
      sheet={{
        activeCount:
          switches.filter((filter) => filter.active).length +
          (history.chip === "all" ? 0 : 1),
        onClear: history.clearSheetFilters,
        children: (
          <>
            <NativeSelect
              id="history-kind"
              label={t("history.filterLabel")}
              value={history.chip}
              onChange={(e) =>
                history.setChip(e.target.value as typeof history.chip)
              }
            >
              {kinds.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </NativeSelect>
            <div>
              {switches.map((filter) => (
                <Switch
                  key={filter.key}
                  data-testid={`filter-${filter.key}`}
                  label={filter.label}
                  checked={filter.active}
                  onCheckedChange={filter.onToggle}
                />
              ))}
            </div>
          </>
        ),
      }}
      summary={
        history.isLoading || history.isError
          ? undefined
          : t("common:results", { count: history.total })
      }
      sortLabel={t("sort.newest")}
    />
  );
}
