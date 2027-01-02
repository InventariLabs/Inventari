import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { PHONE_QUERY, LocationCombobox } from "@/module-sdk";
import { ListControlBar } from "@/components/ui/ListControlBar";
import type { PagingProps } from "@/components/ui/Pagination";
import { SearchableCombobox } from "@/components/ui/SearchableCombobox";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { ItemsSortSelect } from "@/modules/inventory/components/items/ItemsSortSelect";

import { ItemsPhoneTop } from "./ItemsPhoneTop";

type ItemsListTopProps = Omit<
  ComponentProps<typeof ItemsPhoneTop>,
  "summary"
> & {
  /** The account may not read the list: nothing narrows it. */
  refused: boolean;
  /** How many records there are; absent while that is not known. */
  count: number | undefined;
  countLabel: string;
  paging: PagingProps;
};

/**
 * What stands above the product list: the control bar and its filter panel
 * from `md` up, the phone's search, sheet and chips below.
 */
export function ItemsListTop({
  refused,
  count,
  countLabel,
  paging,
  ...props
}: ItemsListTopProps) {
  const { t } = useTranslation(["items", "common"]);
  const isPhone = useMediaQuery(PHONE_QUERY);
  const { filters, chips, showControls, archiveTabs, categoryOptions } = props;

  if (isPhone) {
    if (refused) return null;
    return (
      <ItemsPhoneTop
        {...props}
        summary={count === undefined ? undefined : `${count} ${countLabel}`}
      />
    );
  }

  return (
    <>
      {!refused && (
        <ListControlBar
          primaryTabs={archiveTabs}
          search={{
            value: filters.searchInput,
            onChange: filters.setSearchInput,
            placeholder: t("items:searchPlaceholder"),
          }}
          filterButton={{
            activeCount:
              (filters.storageFilter ? 1 : 0) +
              (filters.categoryFilter ? 1 : 0) +
              (filters.usedUpFilter ? 1 : 0),
            onClick: () => filters.setShowFilters(!filters.showFilters),
            held: !showControls,
          }}
          secondaryFilters={chips}
          resultCount={count}
          resultCountLabel={countLabel}
          paging={paging}
          primaryAction={
            <ItemsSortSelect
              held={!showControls}
              value={`${filters.sortBy}_${filters.sortOrder}`}
              onChange={(value) => {
                const parts = value.split("_");
                const order = parts.pop() as "asc" | "desc";
                const by = parts.join("_") as typeof filters.sortBy;
                filters.setSort(by, order);
              }}
            />
          }
        />
      )}

      {filters.showFilters && (
        <div
          id="items-domain-filters"
          className="field-row grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3 xl:grid-cols-4 p-3 sm:p-4 bg-surface-card rounded-xl border border-border animate-in slide-in-from-top-2 duration-200"
        >
          <LocationCombobox
            label={t("items:table.location")}
            title={t("items:table.location")}
            creatable={false}
            value={filters.storageFilter}
            onChange={filters.setStorageFilter}
            placeholder={t("items:allPlaces")}
            searchPlaceholder={t("common:actions.search")}
            emptyMessage={t("common:noResults")}
            clearable
            clearLabel={t("items:allPlaces")}
          />
          <SearchableCombobox
            label={t("items:table.category")}
            title={t("items:table.category")}
            options={categoryOptions}
            value={filters.categoryFilter}
            onChange={filters.setCategoryFilter}
            placeholder={t("items:allCategories")}
            searchPlaceholder={t("common:actions.search")}
            emptyMessage={t("common:noResults")}
          />
        </div>
      )}
    </>
  );
}
