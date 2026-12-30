import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ListControlBar } from "@/components/ui/ListControlBar";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { PhoneListTop, Switch, type PhoneListTopProps } from "@/module-sdk";
import { attentionLabel } from "@/modules/equipment/components/attentionFilter";
import { useAssetSorts } from "@/modules/equipment/hooks/useAssetSorts";
import type { useAssetListActions } from "@/modules/equipment/hooks/useAssetListActions";
import type {
  EquipmentSortDir,
  EquipmentSortKey,
} from "@/modules/equipment/api/equipment_assets";

interface AssetPhoneTopProps {
  list: ReturnType<typeof useAssetListActions>;
  statusChips: PhoneListTopProps["chips"];
  /** The place the list is narrowed to, in words. */
  placeName: string | undefined;
  /** The place and category fields, the same as in the wide filter panel. */
  children: ReactNode;
}

/** The archive honours neither status nor order, so there both are hidden. */
export function AssetPhoneTop({
  list,
  statusChips,
  placeName,
  children,
}: AssetPhoneTopProps) {
  const { t } = useTranslation(["equipment", "common"]);
  const sorts = useAssetSorts();
  const archived = list.listTab === "archived";
  const sort = `${list.sort}:${list.sortDir}`;

  const summary = archived
    ? t("list.archived_count", { count: list.archivedPagination.total })
    : [
        t("list.showing", { count: list.total }),
        placeName,
        list.attentionFilter && attentionLabel(list.attentionFilter, t),
      ]
        .filter(Boolean)
        .join(" · ");

  // What the sheet holds; the search and the status chips stay as they are.
  const clear = () => {
    list.clearLocationAndCategory();
    list.handleHideRetiredChange(false);
    list.applySort("created_at", "desc");
    list.setListTab("active");
  };

  return (
    <PhoneListTop
      search={{
        value: list.search,
        onChange: list.setSearch,
        placeholder: t("list.search"),
      }}
      chips={archived ? undefined : statusChips}
      summary={summary}
      sortLabel={
        archived
          ? undefined
          : sorts.find((option) => option.value === sort)?.label
      }
      sheet={{
        activeCount: [
          archived,
          list.locationFilter,
          list.categoryFilter,
          list.hideRetired,
        ].filter(Boolean).length,
        onClear: clear,
        children: (
          <>
            <ListControlBar
              primaryTabs={{
                value: list.listTab,
                onChange: list.setListTab,
                options: [
                  { value: "active", label: t("list.active_tab") },
                  { value: "archived", label: t("list.archived_tab") },
                ],
              }}
            />
            {!archived && (
              <>
                <NativeSelect
                  label={t("common:phoneList.order")}
                  value={sort}
                  onChange={(e) => {
                    const [key, dir] = e.target.value.split(":");
                    list.applySort(
                      key as EquipmentSortKey,
                      dir as EquipmentSortDir,
                    );
                  }}
                >
                  {sorts.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </NativeSelect>
                {children}
                <Switch
                  label={t("list.hide_retired")}
                  checked={list.hideRetired}
                  onCheckedChange={list.handleHideRetiredChange}
                />
              </>
            )}
          </>
        ),
      }}
    />
  );
}
