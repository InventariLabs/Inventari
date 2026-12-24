import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ListControlBar } from "@/components/ui/ListControlBar";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { useFilteredList } from "@/module-sdk";
import { cn } from "@/lib/utils";
import {
  SEARCH_LIMIT,
  useOccupancyHits,
} from "@/modules/warehouse/hooks/useOccupancyLookups";
import {
  OCCUPANCY_FILTERS,
  statusTone,
  type OccupancyFilter,
} from "./occupancyModel";

/** The filter the address names; one it does not know filters nothing. */
const filterFrom = (value: string): OccupancyFilter =>
  OCCUPANCY_FILTERS.find((known) => known === value) ?? "all";

/** The search and the filter the address holds, and what the search found. */
export function useOccupancyNarrowing() {
  const { searchInput, setSearchInput, values, setFilter } = useFilteredList({
    show: { default: "all" },
  });
  const filter = filterFrom(values.show);
  const needle = searchInput.trim().toLowerCase();
  const { byLocation: hits, truncated, failure } = useOccupancyHits(needle);
  return {
    searchInput,
    setSearchInput,
    filter,
    setFilter: (value: string) => setFilter("show", value),
    hits,
    truncated,
    failure,
    /** The reader asked for some of the locations, not all of them. */
    narrowed: needle !== "" || filter !== "all",
    /** A search has been asked and has no answer yet. */
    searching: needle !== "" && !hits && !failure,
  };
}

export type OccupancyNarrowing = ReturnType<typeof useOccupancyNarrowing>;

interface OccupancyFindingsProps {
  narrowing: OccupancyNarrowing;
  /** How many shelves the children show; none given, none counted. */
  shelves?: number;
  /** What the colours mean, where the screen has room to say it. */
  legend: boolean;
  viewToggle?: {
    mode: "list" | "grid";
    onChange: (v: "list" | "grid") => void;
  };
  children: ReactNode;
}

/**
 * The "where is…" search and the filter, over the locations they leave — or
 * over the reason there are none to show.
 */
export function OccupancyFindings({
  narrowing,
  shelves,
  legend,
  viewToggle,
  children,
}: OccupancyFindingsProps) {
  const { t } = useTranslation("warehouse");
  const { failure } = narrowing;
  const filterLabels: Record<OccupancyFilter, string> = {
    all: t("occupancy.filters.all"),
    full: t("occupancy.filters.full"),
    over: t("occupancy.filters.over"),
    empty: t("occupancy.filters.empty"),
    noLimit: t("occupancy.filters.noLimit"),
  };
  return (
    <>
      <ListControlBar
        search={{
          value: narrowing.searchInput,
          onChange: narrowing.setSearchInput,
          placeholder: t("occupancy.searchPlaceholder"),
        }}
        primaryTabs={{
          value: narrowing.filter,
          onChange: narrowing.setFilter,
          label: t("occupancy.filterLabel"),
          options: OCCUPANCY_FILTERS.map((value) => ({
            value,
            label: filterLabels[value],
          })),
        }}
        viewToggle={viewToggle}
        resultCount={failure ? undefined : shelves}
        resultCountLabel={t("occupancy.resultsLabel", { count: shelves ?? 0 })}
      />

      {legend && <Legend />}

      {narrowing.truncated && (
        <p className="text-sm text-on-secondary" role="status">
          {t("occupancy.searchTruncated", { count: SEARCH_LIMIT })}
        </p>
      )}

      {failure ? (
        <InlineQueryError
          error={failure.error}
          onRetry={failure.retry}
          message={t("errors.searchOccupancyFailed")}
          className="rounded-xl border border-border px-4 py-6"
        />
      ) : shelves === 0 ? (
        <p className="rounded-xl border border-border px-4 py-6 text-center text-sm text-on-secondary">
          {t("occupancy.noMatch")}
        </p>
      ) : (
        children
      )}
    </>
  );
}

/** What the colours mean — and that the number is always printed too. */
function Legend() {
  const { t } = useTranslation("warehouse");
  const items = [
    {
      key: "ok",
      label: t("occupancy.legend.ok"),
      swatch: statusTone("ok").bar,
    },
    {
      key: "nearlyFull",
      label: t("occupancy.legend.nearlyFull"),
      swatch: statusTone("nearly_full").bar,
    },
    {
      key: "over",
      label: t("occupancy.legend.over"),
      swatch: statusTone("over").bar,
    },
    {
      key: "noLimit",
      label: t("occupancy.legend.noLimit"),
      swatch: "border border-dashed border-gray-400",
    },
  ];
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-on-secondary">
      {items.map((item) => (
        <li key={item.key} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn("h-2 w-3.5 rounded-sm", item.swatch)}
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}
