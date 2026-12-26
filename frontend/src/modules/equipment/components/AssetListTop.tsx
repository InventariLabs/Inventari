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
 * The sort order of the active list. In the archive it is held: unseen from
 * sm up and out of reach, so the Active / Archive tabs, which share its row,
 * do not slide right when it goes.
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
 * What the filter button counts. The archive drops the location and category
 * from the address, so the count of the active list is kept for the held
 * button: its width, badge included, does not change under the tabs.
 */
function useHeldFilterCount(active: boolean, count: number) {
  const [kept, setKept] = useState(count);
  if (active && kept !== count) setKept(count);
  return active ? count : kept;
}

/**
 * Whether a chip of the status segment is lit. "Checked Out" is also what the
 * address's checked_out flag asks for, so it lights for that flag, and "All"
 * only when neither narrows the list.
 */
function segmentLit(key: string, statusFilter: string, checkedOut: boolean) {
  if (key === "all") return !statusFilter && !checkedOut;
  return statusFilter === key || (key === "DEPLOYED" && checkedOut);
}

const STATUS_LABEL_KEYS = {
  AVAILABLE: "status.available",
  DEPLOYED: "status.deployed",
  MAINTENANCE: "status.maintenance",
  OUT_OF_USE: "status.out_of_use",
  RETIRED: "status.retired",
} as const satisfies Record<(typeof ASSET_STATUSES)[number], string>;

/**
 * What searches, narrows and orders the asset list: one top with one sheet on
 * a phone, the control bar and its filter panel from `md:` up.
 */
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
  // Both filters answer the same question: what equipment may call its own. A
  // category enters by its tag; a location by its tag or by holding this
  // module's records (`moduleScope`), and the picker searches that scope on
  // the server. The one place named here is the location the list is
  // narrowed to.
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
      active: segmentLit("all", statusFilter, checkedOut),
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
            // the tab scopes to non-archived assets — label it
            // truthfully, so it does not duplicate the "All" status chip.
            { value: "active", label: t("list.active_tab") },
            { value: "archived", label: t("list.archived_tab") },
          ],
        }}
        secondaryFilters={listTab === "active" ? statusChips : undefined}
        filterButton={{
          // The archive drops the location and category narrowing from the
          // address; the held button keeps the count it showed, so its width
          // does not change and the Active / Archive tabs stay put.
          activeCount: filterCount,
          onClick: () => setShowFilters((v) => !v),
          held: listTab === "archived",
        }}
        primaryAction={
          /* Six options do not need the full width of a 1920px screen. Left
             in a flex row of its own below the bar, the select stretched
             across the page as an empty band, and the screen stacked four
             rows of controls before the first record. The bar's own slot is
             where the product list keeps the same control. In the archive
             it keeps its room, unseen and out of reach, because the tabs
             share its row and would slide right without it. */
          <AssetSortSelect
            held={listTab === "archived"}
            value={`${sort}:${sortDir}`}
            onChange={applySort}
          />
        }
      />

      {listTab === "active" && locationFilter && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-primary-50 dark:bg-primary-900/30 border border-primary-200 dark:border-primary-800 text-xs text-primary-700 dark:text-primary-200">
          {/* Named narrowing: arriving from a location card, the list says
              what it is scoped to and hands back the way out — silent
              narrowing reads as a broken list. */}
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
