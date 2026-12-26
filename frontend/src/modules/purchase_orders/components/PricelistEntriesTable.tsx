import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { UnitPriceText } from "@/modules/shared/components/UnitPrice";
import { AlertTriangle, Coins, Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { cn } from "@/lib/utils";
import { ActionMenu, PhoneListRow, TableOrCards } from "@/module-sdk";
import { PhoneSearchList } from "@/modules/shared/components/PhoneSearchList";
import type { PartnerPricelist } from "../api/pricelist";
import { findDuplicates } from "./pricelistDuplicates";
import { minQuantityText, validityText } from "./priceListText";

interface PricelistEntriesTableProps {
  entries: PartnerPricelist[];
  isLoading: boolean;
  onEdit: (entry: PartnerPricelist) => void;
  onDelete: (entry: PartnerPricelist) => void;
  onCreate: () => void;
  /** True drops the create button and the per-row actions — the table
   *  stays, as a list to read. */
  readOnly?: boolean;
  /** Empty product catalog — the add CTA is disabled and says why. */
  catalogEmpty: boolean;
}

/** What names a row when a screen reader reaches its actions. */
function rowName(entry: {
  product_name?: string | null;
  product_template_id: string;
}) {
  return entry.product_name || entry.product_template_id;
}

export function PricelistEntriesTable({
  entries,
  isLoading,
  onEdit,
  onDelete,
  onCreate,
  readOnly = false,
  catalogEmpty,
}: PricelistEntriesTableProps) {
  const { t } = useTranslation("purchase_orders");
  // Rows already in the table can still contradict each other; the API only
  // stops a new one from joining them.
  const duplicates = useMemo(() => findDuplicates(entries), [entries]);

  if (isLoading) {
    return (
      <div className="py-12 text-center text-sm text-on-secondary">
        {t("common:messages.loading")}
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <EmptyState
        icon={Coins}
        title={t("pricelist.emptyTitle")}
        description={
          readOnly
            ? t("pricelist.emptyDescriptionReadOnly")
            : t("pricelist.emptyDescription")
        }
        primaryAction={
          readOnly ? undefined : (
            <Button
              variant="primary"
              leftIcon={<Plus size={16} />}
              onClick={onCreate}
              disabled={catalogEmpty}
            >
              {t("pricelist.addPrice")}
            </Button>
          )
        }
      />
    );
  }

  const rows = {
    entries,
    duplicates,
    actions: readOnly ? undefined : { onEdit, onDelete },
  };
  return (
    <TableOrCards
      table={
        <Card className="p-0 overflow-hidden">
          <EntriesTable {...rows} />
        </Card>
      }
      cards={<EntryPhoneList {...rows} />}
    />
  );
}

interface EntryListProps {
  entries: PartnerPricelist[];
  duplicates: ReturnType<typeof findDuplicates>;
  /** Absent for a reader who may not change a price. */
  actions?: {
    onEdit: (entry: PartnerPricelist) => void;
    onDelete: (entry: PartnerPricelist) => void;
  };
}

/** The price, struck through while an order reads another for the same offer. */
function EntryAmount({
  entry,
  duplicates,
}: {
  entry: PartnerPricelist;
  duplicates: EntryListProps["duplicates"];
}) {
  return (
    <UnitPriceText
      amount={entry.unit_price}
      currency={entry.currency}
      uomId={entry.uom_id}
      uomSymbol={entry.uom_symbol}
      className={
        duplicates.shadowed.has(entry.id)
          ? "text-on-muted line-through"
          : undefined
      }
    />
  );
}

/** Two prices for one offer are two answers to one question: which applies. */
function EffectiveBadge({ className }: { className?: string }) {
  const { t } = useTranslation("purchase_orders");
  return (
    <Badge variant="warning" className={cn("gap-1", className)}>
      <AlertTriangle size={10} aria-hidden />
      {t("pricelist.duplicateEffective")}
    </Badge>
  );
}

/**
 * Icon-only, so each button carries its words as an `aria-label` and a tooltip,
 * and the label names the product, because nineteen rows of "Edit" and "Delete"
 * are thirty-eight identical names in a row (§11.4).
 */
function EntryActions({
  entry,
  actions,
}: {
  entry: PartnerPricelist;
  actions: NonNullable<EntryListProps["actions"]>;
}) {
  const { t } = useTranslation("purchase_orders");
  return (
    <div className="flex justify-end gap-1">
      <Button
        variant="ghost"
        size="iconSm"
        aria-label={`${t("common:actions.edit")} ${rowName(entry)}`}
        title={t("common:actions.edit")}
        onClick={() => actions.onEdit(entry)}
      >
        <Pencil size={14} />
      </Button>
      <Button
        variant="ghostDanger"
        size="iconSm"
        aria-label={`${t("common:actions.delete")} ${rowName(entry)}`}
        title={t("common:actions.delete")}
        onClick={() => actions.onDelete(entry)}
      >
        <Trash2 size={14} />
      </Button>
    </div>
  );
}

function EntryPhoneList({ entries, duplicates, actions }: EntryListProps) {
  const { t } = useTranslation(["purchase_orders", "common"]);
  return (
    <PhoneSearchList records={entries} words={(entry) => [rowName(entry)]}>
      {(entry) => (
        <PhoneListRow
          key={entry.id}
          title={rowName(entry)}
          onOpen={actions && (() => actions.onEdit(entry))}
          badges={
            duplicates.effective.has(entry.id) ? <EffectiveBadge /> : undefined
          }
          value={<EntryAmount entry={entry} duplicates={duplicates} />}
          action={
            actions && (
              <ActionMenu
                label={t("common:a11y.actionsNamed", { name: rowName(entry) })}
                actions={[
                  {
                    id: "edit",
                    label: t("common:actions.edit"),
                    icon: <Pencil size={16} />,
                    onSelect: () => actions.onEdit(entry),
                  },
                  {
                    id: "delete",
                    label: t("common:actions.delete"),
                    icon: <Trash2 size={16} />,
                    destructive: true,
                    onSelect: () => actions.onDelete(entry),
                  },
                ]}
              />
            )
          }
        >
          <div className="text-xs text-on-muted">
            <p>{minQuantityText(t, entry)}</p>
            <p>{validityText(t, entry)}</p>
            {duplicates.shadowed.has(entry.id) && (
              <p>{t("pricelist.duplicateShadowed")}</p>
            )}
          </div>
        </PhoneListRow>
      )}
    </PhoneSearchList>
  );
}

function EntriesTable({ entries, duplicates, actions }: EntryListProps) {
  const { t } = useTranslation("purchase_orders");
  return (
    <CardContent className="overflow-x-auto p-0">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-surface-inset text-left text-xs uppercase tracking-wide text-on-muted">
            <th scope="col" className="px-4 py-3 sm:px-6">
              {t("pricelist.product")}
            </th>
            <th scope="col" className="px-4 py-3 sm:px-6">
              {t("pricelist.price")}
            </th>
            <th scope="col" className="px-4 py-3 sm:px-6">
              {t("pricelist.validity")}
            </th>
            <th scope="col" className="px-4 py-3 sm:px-6">
              {t("pricelist.minQuantity")}
            </th>
            <th scope="col" className="px-4 py-3 text-right sm:px-6">
              {t("pricelist.actions")}
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr
              key={entry.id}
              className="border-b border-surface-inset/60 last:border-0"
            >
              <td className="px-4 py-3 font-medium text-on sm:px-6">
                {entry.product_name || entry.product_template_id}
              </td>
              <td className="px-4 py-3 sm:px-6">
                <EntryAmount entry={entry} duplicates={duplicates} />
                {duplicates.effective.has(entry.id) && (
                  <EffectiveBadge className="ml-2" />
                )}
                {duplicates.shadowed.has(entry.id) && (
                  <span className="ml-2 text-xs text-on-muted">
                    {t("pricelist.duplicateShadowed")}
                  </span>
                )}
              </td>
              <td className="px-4 py-3 text-on-secondary sm:px-6">
                {validityText(t, entry)}
              </td>
              <td className="px-4 py-3 text-on-secondary sm:px-6">
                {minQuantityText(t, entry)}
              </td>
              <td className="px-4 py-3 sm:px-6">
                {actions && <EntryActions entry={entry} actions={actions} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </CardContent>
  );
}
