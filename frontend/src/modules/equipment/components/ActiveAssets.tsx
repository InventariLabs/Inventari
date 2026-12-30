import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Monitor, X } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { GettingStarted } from "@/components/ui/GettingStarted";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryError } from "@/components/ui/QueryResult";
import { Pagination, PhoneList, TableOrCards } from "@/module-sdk";
import { AssetPhoneRow } from "@/modules/equipment/components/AssetPhoneRow";
import { AssetTable } from "@/modules/equipment/components/AssetTable";
import { attentionLabel } from "@/modules/equipment/components/attentionFilter";
import { ClearableFilterBadge } from "@/modules/equipment/components/ClearableFilterBadge";
import { useAssetImage } from "@/modules/equipment/hooks/useAssetImage";
import { useLocationLabel } from "@/modules/equipment/hooks/useLocationLabel";
import type { useAssetListActions } from "@/modules/equipment/hooks/useAssetListActions";

/** Names what emptied the list, most specific first; first-run has its own screen. */
function emptyHeading(
  t: TFunction,
  f: {
    statusFilter: string;
    statusLabel: string;
    checkedOut: boolean;
    hasListFilters: boolean;
  },
) {
  if (f.statusFilter) {
    return t("equipment:list.empty_filtered_status", { status: f.statusLabel });
  }
  if (f.checkedOut) return t("equipment:list.empty_filtered_checked_out");
  if (f.hasListFilters) return t("equipment:list.empty_filtered");
  return t("equipment:list.no_results");
}

/**
 * Chips for narrowing beyond the filter panel. The retired one arrives from the
 * overview's fleet rows.
 */
function FilterBadges({
  statusLabel,
  onClearStatus,
  attention,
  onClearAttention,
  hideRetired,
  onShowRetired,
  checkedOut,
  onClearCheckedOut,
}: {
  statusLabel: string;
  onClearStatus: () => void;
  attention: string;
  onClearAttention: () => void;
  hideRetired: boolean;
  onShowRetired: () => void;
  checkedOut: boolean;
  onClearCheckedOut: () => void;
}) {
  const { t } = useTranslation("equipment");
  return (
    <>
      {statusLabel && (
        <ClearableFilterBadge
          label={statusLabel}
          clearLabel={t("list.clear_filter", "Clear status filter")}
          onClear={onClearStatus}
        />
      )}
      {attention && (
        <ClearableFilterBadge
          label={attention}
          clearLabel={t("list.clear_attention")}
          onClear={onClearAttention}
        />
      )}
      {hideRetired && (
        <ClearableFilterBadge
          label={t("list.retired_hidden")}
          clearLabel={t("list.show_retired")}
          onClear={onShowRetired}
        />
      )}
      {checkedOut && (
        <ClearableFilterBadge
          label={t("status.deployed")}
          clearLabel={t("list.clear_checked_out", "Clear checked-out filter")}
          onClear={onClearCheckedOut}
        />
      )}
    </>
  );
}

interface ActiveAssetsProps {
  list: ReturnType<typeof useAssetListActions>;
  canWrite: boolean;
  isPhone: boolean;
  /** A phone's rows show their checkboxes. */
  selecting: boolean;
  /** The list is narrowed beyond the search. */
  hasListFilters: boolean;
  onImport: () => void;
}

/** The register's live tab: its rows, or why there are none. */
export function ActiveAssets({
  list,
  canWrite,
  isPhone,
  selecting,
  hasListFilters,
  onImport,
}: ActiveAssetsProps) {
  const { t } = useTranslation("equipment");
  const {
    search,
    selectedIds,
    toggleSelect,
    toggleSelectAll,
    statusFilter,
    handleStatusFilter,
    attentionFilter,
    clearAttention,
    checkedOut,
    handleCheckedOutChange,
    hideRetired,
    handleHideRetiredChange,
    clearFiltersAndSearch,
    sort,
    sortDir,
    handleSortChange,
    isLoading,
    error,
    refetch,
    items,
    skip,
    limit,
    total,
    onPrev,
    onNext,
    resetPagination,
  } = list;

  const assetImage = useAssetImage();
  const locationLabel = useLocationLabel(items.map((i) => i.location_id));
  const statusLabel = statusFilter
    ? t(`status.${statusFilter.toLowerCase()}` as const)
    : "";

  const handleClearFilters = () => {
    clearFiltersAndSearch();
    resetPagination();
  };

  if (error) return <QueryError error={error} onRetry={() => refetch()} />;
  if (isLoading) return <LoadingSpinner />;

  if (items.length === 0 && !search && !hasListFilters) {
    return (
      <GettingStarted
        moduleName="equipment"
        icon={Monitor}
        description={t("list.gettingStarted.description")}
        steps={[
          {
            title: t("list.gettingStarted.step1.title"),
            description: t("list.gettingStarted.step1.description"),
            ctaLabel: t("list.gettingStarted.step1.cta"),
            ctaTo: "/equipment/add",
          },
          {
            title: t("list.gettingStarted.stepImport.title"),
            description: t("list.gettingStarted.stepImport.description"),
            ctaLabel: t("list.gettingStarted.stepImport.cta"),
            onCta: onImport,
          },
          {
            title: t("list.gettingStarted.step2.title"),
            description: t("list.gettingStarted.step2.description"),
          },
          {
            title: t("list.gettingStarted.step3.title"),
            description: t("list.gettingStarted.step3.description"),
          },
        ]}
      />
    );
  }

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <Monitor size={48} className="text-on-muted/40 mb-4" />
        <h3 className="text-base md:text-lg font-semibold text-on mb-1">
          {emptyHeading(t, {
            statusFilter,
            statusLabel,
            checkedOut,
            hasListFilters,
          })}
        </h3>
        {(hasListFilters || search) && (
          <Button
            variant="outline"
            size="sm"
            className="mt-3.5 md:mt-5"
            leftIcon={<X size={14} />}
            onClick={handleClearFilters}
          >
            {t("list.clear_filters", "Clear")}
          </Button>
        )}
      </div>
    );
  }

  /**
   * The deselect branch clears everything, like the bar's X, so it uses the same
   * words (UI_GUIDELINES §14.4). Each branch has a literal `t` key: the i18n gate
   * cannot see keys inside a ternary.
   */
  const selectionLabel = (() => {
    const pageScoped = total > items.length;
    if (selectedIds.size === items.length) {
      return t("common:actions.clearSelection");
    }
    return pageScoped ? t("actions.select_page") : t("actions.select_all");
  })();

  return (
    <div className="space-y-2">
      {(!isPhone || selecting) && (
        <div className="flex items-center gap-2 px-1 mb-1">
          {canWrite && (
            <Button
              size="content"
              type="button"
              variant="ghost"
              onClick={toggleSelectAll}
              className="h-touch md:h-8 px-1.5 text-xs text-on-muted hover:text-on hover:bg-transparent active:bg-transparent"
            >
              {selectionLabel}
            </Button>
          )}
          {/* A phone has the count and the filters above the list. */}
          {!isPhone && (
            <>
              <span className="text-xs text-on-muted">
                {t("list.showing", {
                  count: total,
                  defaultValue: `${total} assets`,
                })}
              </span>
              <FilterBadges
                statusLabel={statusLabel}
                onClearStatus={() => handleStatusFilter("")}
                attention={
                  attentionFilter ? attentionLabel(attentionFilter, t) : ""
                }
                onClearAttention={clearAttention}
                hideRetired={hideRetired}
                onShowRetired={() => handleHideRetiredChange(false)}
                checkedOut={checkedOut}
                onClearCheckedOut={() => handleCheckedOutChange(false)}
              />
            </>
          )}
        </div>
      )}
      {/* A table from `md:` up, rows on a phone. */}
      <TableOrCards
        table={
          <AssetTable
            items={items}
            selectable={canWrite}
            selectedIds={selectedIds}
            onToggleSelect={toggleSelect}
            onToggleSelectAll={toggleSelectAll}
            sort={sort}
            sortDir={sortDir}
            onSortChange={handleSortChange}
            locationLabel={locationLabel}
          />
        }
        cards={
          <PhoneList>
            {items.map((item) => (
              <AssetPhoneRow
                key={item.id}
                item={item}
                selecting={selecting}
                isSelected={selectedIds.has(item.id)}
                onToggleSelect={toggleSelect}
                image={assetImage(item)}
                locationName={locationLabel(
                  item.location_id,
                  item.location_name,
                )}
                showWarranty={sort === "warranty_until"}
              />
            ))}
          </PhoneList>
        }
      />
      <Pagination
        skip={skip}
        limit={limit}
        total={total}
        onPrev={onPrev}
        onNext={onNext}
      />
    </div>
  );
}
