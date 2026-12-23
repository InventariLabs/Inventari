import {
  Package,
  Tag,
  Calendar,
  AlertTriangle,
  TrendingDown,
  Edit2,
  Trash2,
  RefreshCw,
  CheckCircle,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import type { Item } from "@/types";
import { TranslateFn } from "@/types/i18n";
import { isExpired, isExpiringSoon, formatDate } from "./helpers";
import { formatQuantityValue } from "@/utils/formatters";
import { unitLabel } from "@/lib/i18nHelpers";
import { effectiveExpiry, useMediaQuery } from "@/module-sdk";

interface Props {
  t: TranslateFn;
  filteredItems: Item[];
  /** ``StorageType.behavior_mode`` of the location — what it does, not what
      it is called. A type code would tie this table to one vertical's
      vocabulary; the mode is a property every type carries. */
  behaviorMode?: string;
  onItemClick: (item: Item) => void;
  onConsumeItem: (itemId: string) => void;
  onEditItem: (itemId: string) => void;
  onDeleteItem: (item: Item) => void;
  /** Whether to offer the row actions — all three ask for `items:write`. */
  canWriteItems?: boolean;
  isConsumePending: boolean;
  consumePendingId: string | undefined;
  isDeletePending: boolean;
  getCategoryName: (
    cat: { name: string; code?: string | null } | undefined | null,
    categoryId: string | null | undefined,
  ) => string;
}

/** The date a location dates its records by; which one is the header's word. */
function DateValue({ date }: { date: string | null | undefined }) {
  if (!date) return <span className="text-xs text-on-muted">-</span>;
  return (
    <div className="flex items-center gap-1 whitespace-nowrap text-xs text-on-secondary">
      <Calendar size={14} />
      <span>{formatDate(date)}</span>
    </div>
  );
}

/** The day a record has to be used by, marked when it is near or past. */
function ExpiryValue({ item }: { item: Item }) {
  const expiry = effectiveExpiry(item);
  if (!expiry) return <span className="text-xs text-on-muted">-</span>;
  const expired = isExpired(expiry);
  const soon = !expired && isExpiringSoon(expiry);
  return (
    <div
      className={cn(
        "flex items-center gap-1 whitespace-nowrap text-xs",
        expired
          ? "text-red-600"
          : soon
            ? "text-orange-600"
            : "text-on-secondary",
      )}
    >
      <Calendar size={14} />
      <span className={expired ? "line-through" : ""}>
        {formatDate(expiry)}
      </span>
      {expired && <AlertTriangle size={14} />}
      {soon && <TrendingDown size={14} />}
    </div>
  );
}

/**
 * The amount and its unit. The unit slot says "—" for a product that records
 * no unit, the way the products list does. Standing "pcs" in for a missing
 * unit reads 500 g of something as 500 pieces — and 2661 of 3243 products
 * record none.
 */
function QuantityValue({ t, item }: { t: TranslateFn; item: Item }) {
  return (
    <div className="flex items-center gap-1">
      <span className="text-sm tabular-nums text-on">
        {formatQuantityValue(item.quantity, item.uom?.rounding)}
      </span>
      <span
        className="text-xs font-medium text-on-muted"
        title={item.uom?.symbol ? undefined : t("items:stock.noUnitRecorded")}
      >
        {unitLabel(t, item.uom?.symbol) || "—"}
      </span>
    </div>
  );
}

/** A column folded under the product's name, with its heading beside it. */
function Folded({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-1">
      <span>{label}:</span>
      {children}
    </div>
  );
}

export function StorageItemsTable({
  t,
  filteredItems,
  behaviorMode,
  onItemClick,
  onConsumeItem,
  onEditItem,
  onDeleteItem,
  canWriteItems = true,
  isConsumePending,
  consumePendingId,
  isDeletePending,
  getCategoryName,
}: Props) {
  const isFreezing = behaviorMode === "FREEZING";
  const dateLabel = isFreezing
    ? t("locations:detail.table.freezeDate")
    : t("locations:detail.table.storageDate");
  // Beside the location tree the card is narrower than all the columns, and
  // the ones at the end are the row's actions. The dates fold under the name
  // first, then the amount and the picture go.
  const dateColumns = !useMediaQuery("(max-width: 1279px)");
  const quantityColumn = !useMediaQuery("(max-width: 1023px)");

  return (
    <div className="bg-surface-card rounded-xl shadow-sm border overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead className="bg-surface border-b">
            {/* The products list fixes its header row on the row, not on
                every cell — the same one class, read once (§1.2). */}
            <tr className="text-xs font-medium uppercase tracking-wider text-on-muted whitespace-nowrap">
              {/* Spare width goes to the names, not to the figures. */}
              <th className="w-full px-3 py-3 text-left">
                {t("locations:detail.table.product")}
              </th>
              {quantityColumn && (
                <th className="px-3 py-3 text-left">
                  {t("locations:detail.table.quantity")}
                </th>
              )}
              {dateColumns && (
                <>
                  <th className="px-3 py-3 text-left">{dateLabel}</th>
                  <th className="px-3 py-3 text-left">
                    {t("locations:detail.table.expiryDate")}
                  </th>
                </>
              )}
              <th className="px-3 py-3 text-right">
                {t("locations:detail.table.actions")}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {filteredItems.map((item: Item) => {
              // Outside a freezer the column is "Added", and the date it means
              // is the one the detail page shows under that name.
              const date = isFreezing ? item.freeze_date : item.added_date;
              return (
                <tr key={item.id} className="hover:bg-surface">
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-3">
                      {quantityColumn &&
                        (item.image_url ? (
                          <img
                            src={item.image_url}
                            alt={item.name}
                            loading="lazy"
                            className="w-10 h-10 shrink-0 rounded-lg object-cover"
                          />
                        ) : (
                          <div className="w-10 h-10 shrink-0 bg-surface-raised rounded-lg flex items-center justify-center">
                            <Package size={20} className="text-on-muted" />
                          </div>
                        ))}
                      <div
                        className={cn(
                          "cursor-pointer group",
                          dateColumns ? "min-w-48 break-words" : "row-name",
                        )}
                        onClick={() => onItemClick(item)}
                      >
                        <p className="text-sm font-semibold text-on group-hover:text-primary-600 transition-colors">
                          {item.name}
                        </p>
                        {item.description && (
                          <p className="text-[10px] text-on-muted italic line-clamp-1">
                            {item.description}
                          </p>
                        )}
                        {item.brand && (
                          <p className="text-sm text-on-secondary">
                            {item.brand}
                          </p>
                        )}
                        {/* Under the name, as in the products list: columns of
                            their own push the row's actions out of the card
                            beside the location tree. */}
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-on-secondary">
                          <span className="inline-flex items-center gap-1 rounded bg-surface-raised px-1.5 py-0.5">
                            <Tag size={12} className="shrink-0" />
                            {getCategoryName(item.category, item.category_id)}
                          </span>
                          {item.shelf_location && (
                            <span>
                              {t("locations:detail.table.location")}:{" "}
                              {item.shelf_location}
                            </span>
                          )}
                          {!quantityColumn && (
                            <Folded
                              label={t("locations:detail.table.quantity")}
                            >
                              <QuantityValue t={t} item={item} />
                            </Folded>
                          )}
                          {!dateColumns && date && (
                            <Folded label={dateLabel}>
                              <DateValue date={date} />
                            </Folded>
                          )}
                          {!dateColumns && effectiveExpiry(item) && (
                            <Folded
                              label={t("locations:detail.table.expiryDate")}
                            >
                              <ExpiryValue item={item} />
                            </Folded>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>
                  {quantityColumn && (
                    <td className="px-3 py-3">
                      <QuantityValue t={t} item={item} />
                    </td>
                  )}
                  {dateColumns && (
                    <>
                      <td className="px-3 py-3">
                        <DateValue date={date} />
                      </td>
                      <td className="px-3 py-3">
                        <ExpiryValue item={item} />
                      </td>
                    </>
                  )}
                  <td className="px-3 py-3 text-right">
                    {canWriteItems && (
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onConsumeItem(item.id)}
                          disabled={
                            isConsumePending && consumePendingId === item.id
                          }
                          className="text-on-muted hover:text-accent-600 hover:bg-accent-50 active:bg-accent-50"
                          title={t("items:actions.consume", {
                            defaultValue: "Remove",
                          })}
                          aria-label={t("items:actions.consume", {
                            defaultValue: "Remove",
                          })}
                        >
                          {isConsumePending && consumePendingId === item.id ? (
                            <RefreshCw size={16} className="animate-spin" />
                          ) : (
                            <CheckCircle size={16} />
                          )}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onEditItem(item.id)}
                          className="text-on-primary hover:bg-primary-50 active:bg-primary-50"
                          title={t("items:actions.edit")}
                          aria-label={t("items:actions.edit")}
                        >
                          <Edit2 size={16} />
                        </Button>
                        <Button
                          variant="ghostDanger"
                          size="icon"
                          onClick={() => onDeleteItem(item)}
                          disabled={isDeletePending}
                          title={t("items:actions.delete")}
                          aria-label={t("items:actions.delete")}
                        >
                          <Trash2 size={16} />
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
