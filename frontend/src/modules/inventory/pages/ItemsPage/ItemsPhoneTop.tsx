import { useTranslation } from "react-i18next";
import { useLocation, useNavigationType } from "react-router-dom";
import {
  ListControlBar,
  type ListControlBarPrimaryTabsProps,
  type ListControlBarSecondaryFilter,
} from "@/components/ui/ListControlBar";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { PhoneListTop, Switch, LocationCombobox } from "@/module-sdk";
import {
  SearchableCombobox,
  type SearchableComboboxProps,
} from "@/components/ui/SearchableCombobox";
import { itemSortOptions } from "@/modules/inventory/components/items/ItemsSortSelect";
import type { useItemFilters } from "@/modules/inventory/hooks/useItemFilters";
import { HiddenRecordsNotice } from "@/modules/shared/components/HiddenRecordsNotice";

interface ItemsPhoneTopProps {
  filters: ReturnType<typeof useItemFilters>;
  /** The chips the desktop row draws, in its order; empty-account rules apply. */
  chips: ListControlBarSecondaryFilter[];
  /** The chips modules add to the list. */
  moduleChips: ListControlBarSecondaryFilter[];
  /** False over an empty account, where nothing is left to narrow or order. */
  showControls: boolean;
  archiveTabs: ListControlBarPrimaryTabsProps;
  categoryOptions: SearchableComboboxProps["options"];
  groupByCategory: boolean;
  onGroupByCategory: (on: boolean) => void;
  summary?: string;
  /** Rows of modules the list leaves out. */
  hiddenCount: number;
}

/** The chips a phone keeps one tap away; the rest are switches in the sheet. */
const PHONE_CHIPS = ["needs_attention", "low_stock", "expired"];

/**
 * The product list's top on a phone: search, the sheet of all filters and the order,
 * the attention chips and the count.
 */
export function ItemsPhoneTop({
  filters,
  chips,
  moduleChips,
  showControls,
  archiveTabs,
  categoryOptions,
  groupByCategory,
  onGroupByCategory,
  summary,
  hiddenCount,
}: ItemsPhoneTopProps) {
  const { t } = useTranslation(["items", "common"]);
  // The start page's search field opens this list to type in; Back to the list does
  // not.
  const { state } = useLocation();
  const cameToSearch = useNavigationType() === "PUSH" && state?.focusSearch;
  const shortcuts = chips.filter((chip) => PHONE_CHIPS.includes(chip.key));
  const expiring = chips.find((chip) => chip.key === "expiring");
  const sort = `${filters.sortBy}_${filters.sortOrder}`;
  const sorts = itemSortOptions(t);

  // "Near expiry only" narrows like a chip, so it clears "All" too: an address can
  // arrive with it on.
  const narrowing = [...shortcuts, ...(expiring ? [expiring] : [])];
  const all = {
    key: "all",
    label: t("items:chipAll"),
    active: narrowing.every((chip) => !chip.active),
    onToggle: () =>
      narrowing
        .filter((chip) => chip.active)
        .forEach((chip) => chip.onToggle()),
  };

  const switches = [
    ...(expiring ? [expiring] : []),
    {
      key: "used_up",
      label: t("items:showUsedUp"),
      active: filters.usedUpFilter,
      onToggle: () => filters.setUsedUpFilter(!filters.usedUpFilter),
    },
    ...(showControls
      ? [
          {
            key: "group_by_category",
            label: t("items:groupByCategory"),
            active: groupByCategory,
            onToggle: () => onGroupByCategory(!groupByCategory),
          },
          ...moduleChips,
        ]
      : []),
  ];

  const activeCount = [
    filters.storageFilter,
    filters.categoryFilter,
    filters.usedUpFilter,
    filters.expiringFilter,
    ...moduleChips.map((chip) => chip.active),
  ].filter(Boolean).length;

  // Clears everything the sheet holds; search and chips stay.
  const clear = () => {
    filters.setStorageFilter("");
    filters.setCategoryFilter("");
    filters.setUsedUpFilter(false);
    filters.setExpiringFilter(false);
    moduleChips
      .filter((chip) => chip.active)
      .forEach((chip) => chip.onToggle());
    onGroupByCategory(false);
    filters.setSort("created_at", "desc");
  };

  return (
    <PhoneListTop
      search={{
        value: filters.searchInput,
        onChange: filters.setSearchInput,
        placeholder: t("items:searchPlaceholder"),
        autoFocus: cameToSearch === true,
      }}
      chips={showControls ? [all, ...shortcuts] : undefined}
      summary={summary}
      sortLabel={
        showControls
          ? sorts.find((option) => option.value === sort)?.label
          : undefined
      }
      hidden={
        hiddenCount > 0
          ? {
              label: t("items:hidden.countShort", { count: hiddenCount }),
              notice: (
                <HiddenRecordsNotice
                  message={t("items:hidden.inlineCount", {
                    count: hiddenCount,
                  })}
                  actionLabel={t("items:hidden.openSettings")}
                />
              ),
            }
          : undefined
      }
      sheet={{
        activeCount,
        onClear: clear,
        children: (
          <>
            <ListControlBar primaryTabs={archiveTabs} />
            {showControls && (
              <>
                <NativeSelect
                  label={t("common:phoneList.order")}
                  value={sort}
                  onChange={(e) => {
                    const parts = e.target.value.split("_");
                    const order = parts.pop() as "asc" | "desc";
                    const by = parts.join("_") as typeof filters.sortBy;
                    filters.setSort(by, order);
                  }}
                >
                  {sorts.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </NativeSelect>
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
              </>
            )}
            <div>
              {switches.map((option) => (
                <Switch
                  key={option.key}
                  data-testid={`filter-${option.key}`}
                  label={option.label}
                  checked={option.active}
                  onCheckedChange={option.onToggle}
                />
              ))}
            </div>
          </>
        ),
      }}
    />
  );
}
