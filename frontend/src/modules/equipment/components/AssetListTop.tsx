import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MapPin } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ListControlBar } from "@/components/ui/ListControlBar";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { cn } from "@/lib/utils";
import { PHONE_QUERY, useLocationsById, useMediaQuery } from "@/module-sdk";
import { AssetPhoneTop } from "@/modules/equipment/components/AssetPhoneTop";
import {
  CategoryFilter,
  LocationFilter,
} from "@/modules/equipment/components/AssetFilterSelects";
import {
  ASSET_STATUSES,
  type useAssetListActions,
} from "@/modules/equipment/hooks/useAssetListActions";
import { useAssetSorts } from "@/modules/equipment/hooks/useAssetSorts";
import { useAllCategories } from "@/modules/shared/hooks/useCategories";
import type {
  EquipmentSortDir,
  EquipmentSortKey,
} from "@/modules/equipment/api/equipment_assets";

/**
 * In the archive the select is held (from sm up unseen and out of reach), so
 * the Active / Archive tabs on its row do not shift.
 */
function AssetSortSelect({
  held,
  value,
  onChange,
}: {
  held: boolean;
  value: string;
  onChange: (key: EquipmentSortKey, dir: EquipmentSortDir) => void;
}) {
  const { t } = useTranslation("equipment");
  const sorts = useAssetSorts();
  return (
    <NativeSelect
      wrapperClassName={cn(
        "w-fit max-w-xs",
        held && "hidden sm:block sm:invisible",
      )}
      disabled={held}
      aria-hidden={held || undefined}
      value={value}
      onChange={(e) => {
        const [key, dir] = e.target.value.split(":");
        onChange(key as EquipmentSortKey, dir as EquipmentSortDir);
      }}
      className="text-xs"
      aria-label={t("list.sort.label", "Sort assets")}
    >
      {sorts.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </NativeSelect>
  );
}

/**
 * The archive drops location and category from the address, so the active
 * list's count is kept: the held filter button keeps its width.
 */
function useHeldFilterCount(active: boolean, count: number) {
  const [kept, setKept] = useState(count);
  if (active && kept !== count) setKept(count);
  return active ? count : kept;
}

/**
 * "Checked Out" also lights for the address's checked_out flag; "All" only when
 * no status, checked-out flag or overview count narrows the list.
 */
function segmentLit(
  key: string,
  statusFilter: string,
  checkedOut: boolean,
  attention = "",
) {
  if (key === "all") return !statusFilter && !checkedOut && !attention;
  return statusFilter === key || (key === "DEPLOYED" && checkedOut);
}

const STATUS_LABEL_KEYS = {
  AVAILABLE: "status.available",
  DEPLOYED: "status.deployed",
  MAINTENANCE: "status.maintenance",
  OUT_OF_USE: "status.out_of_use",
  RETIRED: "status.retired",
} as const satisfies Record<(typeof ASSET_STATUSES)[number], string>;

/** One top with one sheet on a phone; control bar and filter panel from `md:` up. */
export function AssetListTop({
  list,
}: {
  list: ReturnType<typeof useAssetListActions>;
}) {
  const { t } = useTranslation("equipment");
  const isPhone = useMediaQuery(PHONE_QUERY);
  const {
    search,
    setSearch,
    listTab,
    setListTab,
    statusFilter,
    handleStatusFilter,
    attentionFilter,
    checkedOut,
    locationFilter,
    handleLocationFilter,
    categoryFilter,
    setCategoryFilter,
    clearLocationAndCategory,
    sort,
    sortDir,
    applySort,
    resetPagination,
  } = list;

  const {
    data: allCategories = [],
    error: categoriesError,
    refetch: refetchCategories,
  } = useAllCategories();
  // Both pickers offer only what equipment may call its own: a category by its
  // tag, a location by its tag or by holding this module's records
  // (`moduleScope`). The one place named here is the one the list is narrowed to.
  const { byId: narrowedTo } = useLocationsById([locationFilter]);
  const placeName = narrowedTo.get(locationFilter)?.name ?? locationFilter;

  const filterCount = useHeldFilterCount(
    listTab === "active",
    (locationFilter ? 1 : 0) + (categoryFilter ? 1 : 0),
  );
  const [showFilters, setShowFilters] = useState(
    !!(locationFilter || categoryFilter),
  );

  const statusChips = [
    {
      key: "all",
      label: t("list.all_statuses", "All"),
      active: segmentLit("all", statusFilter, checkedOut, attentionFilter),
      onToggle: () => handleStatusFilter(""),
    },
    ...ASSET_STATUSES.map((s) => ({
      key: s,
      label: t(STATUS_LABEL_KEYS[s]),
      active: segmentLit(s, statusFilter, checkedOut),
      onToggle: () => handleStatusFilter(s),
    })),
  ];
  const filterFields = (
    <>
      <LocationFilter
        value={locationFilter}
        onChange={(value) => {
          handleLocationFilter(value);
          resetPagination();
        }}
      />
      <CategoryFilter
        value={categoryFilter}
        onChange={(value) => {
          setCategoryFilter(value);
          resetPagination();
        }}
        options={allCategories}
        error={categoriesError}
        onRetry={refetchCategories}
      />
    </>
  );

  if (isPhone) {
    return (
      <AssetPhoneTop
        list={list}
        statusChips={statusChips}
        placeName={placeName}
      >
        {filterFields}
      </AssetPhoneTop>
    );
  }

  return (
    <>
      <ListControlBar
        search={{
          value: search,
          onChange: setSearch,
          placeholder: t("list.search", "Search assets…"),
        }}
        primaryTabs={{
          value: listTab,
          onChange: setListTab,
          options: [
            // "Active" means non-archived, so it does not read like the "All" status chip.
            { value: "active", label: t("list.active_tab") },
            { value: "archived", label: t("list.archived_tab") },
          ],
        }}
        secondaryFilters={listTab === "active" ? statusChips : undefined}
        filterButton={{
          // Held in the archive, showing the active list's count, so the Active /
          // Archive tabs do not move.
          activeCount: filterCount,
          onClick: () => setShowFilters((v) => !v),
          held: listTab === "archived",
        }}
        primaryAction={
          /* In the bar's own slot, as on the product list, not on a row of its own.
          Held in the archive: the tabs share its row and would slide right. */
          <AssetSortSelect
            held={listTab === "archived"}
            value={`${sort}:${sortDir}`}
            onChange={applySort}
          />
        }
      />

      {listTab === "active" && locationFilter && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-primary-50 dark:bg-primary-900/30 border border-primary-200 dark:border-primary-800 text-xs text-primary-700 dark:text-primary-200">
          {/* Arriving from a location card, the list names its narrowing and offers
          the way out: silent narrowing reads as a broken list. */}
          <MapPin size={14} className="shrink-0" />
          <span>
            {t("list.narrowed_to_location", {
              name: placeName,
            })}
          </span>
          <Button
            variant="ghost"
            size="iconSm"
            onClick={() => handleLocationFilter("")}
            aria-label={t("list.clear_narrowed")}
            className="text-primary-700 dark:text-primary-200"
          >
            ✕
          </Button>
        </div>
      )}

      {listTab === "active" && showFilters && (
        <div className="flex items-center gap-2 flex-wrap">
          {filterFields}
          {(locationFilter || categoryFilter) && (
            <Button
              variant="ghost"
              className="text-xs text-on-muted"
              onClick={() => {
                clearLocationAndCategory();
                resetPagination();
              }}
            >
              {t("list.clear_filters", "Clear")}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
