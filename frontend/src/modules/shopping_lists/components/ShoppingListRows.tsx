import { useTranslation } from "react-i18next";
import { CheckCircle, Circle, Trash2, Zap } from "lucide-react";
import Button from "@/components/ui/Button";
import { useMoney } from "@/hooks/useMoney";
import { unitLabel } from "@/lib/i18nHelpers";
import { AddRow, LineRow, RecordFrame } from "@/module-sdk";
import { useShoppingNote } from "@/modules/shopping_lists/hooks/useShoppingNote";
import { tickId } from "@/modules/shopping_lists/hooks/useTickFocus";
import type { ShoppingListItem } from "@/modules/shopping_lists/types/shopping";
import { cn } from "@/lib/utils";
import { formatQuantityValue } from "@/utils/formatters";

interface ShoppingListRowsProps {
  pending: ShoppingListItem[];
  purchased: ShoppingListItem[];
  currency?: string;
  canWrite: boolean;
  recipesEnabled: boolean;
  onToggle: (item: ShoppingListItem) => void;
  onDelete: (item: ShoppingListItem) => void;
  onAdd: () => void;
}

/** The mark that says whether a line is bought, and ticks it off. */
function Tick({
  item,
  canWrite,
  onToggle,
}: {
  item: ShoppingListItem;
  canWrite: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation("shopping_lists");
  const mark = item.is_purchased ? (
    <CheckCircle
      size={24}
      className="text-on-success max-md:size-5 max-md:stroke-[1.75]"
    />
  ) : (
    <Circle size={24} className="max-md:size-5 max-md:stroke-[1.75]" />
  );
  if (!canWrite) {
    return (
      <span
        className="shrink-0 text-on-muted"
        role="img"
        aria-label={
          item.is_purchased
            ? t("detail.purchasedNamed", { name: item.name })
            : t("detail.toBuyNamed", { name: item.name })
        }
      >
        {mark}
      </span>
    );
  }
  return (
    <Button
      id={tickId(item.id)}
      data-testid="purchase-checkbox"
      type="button"
      size="icon"
      variant="ghost"
      onClick={onToggle}
      aria-label={t("detail.purchasedNamed", { name: item.name })}
      aria-pressed={item.is_purchased}
      className="-ml-2.5 shrink-0 text-on-muted hover:bg-transparent"
    >
      {mark}
    </Button>
  );
}

function ItemRow({
  item,
  currency,
  canWrite,
  onToggle,
  onDelete,
}: {
  item: ShoppingListItem;
  currency?: string;
  canWrite: boolean;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation(["shopping_lists", "common"]);
  const money = useMoney();
  const note = useShoppingNote(item);
  const urgent = item.priority > 0 && !item.is_purchased;

  return (
    <LineRow
      testId="shopping-list-row"
      lead={<Tick item={item} canWrite={canWrite} onToggle={onToggle} />}
      name={
        <span
          className={cn(
            item.is_purchased && "font-normal text-on-muted line-through",
          )}
        >
          {item.name}
        </span>
      }
      detail={
        !item.is_purchased &&
        (urgent || note.length > 0) && (
          <>
            {urgent && (
              <span
                className={cn(
                  "mr-1.5 inline-flex items-center gap-1 font-medium",
                  item.priority > 1 ? "text-on-danger" : "text-on-warning",
                )}
              >
                <Zap size={12} fill="currentColor" aria-hidden="true" />
                {t("shopping_lists:addItem.priority.urgent")}
              </span>
            )}
            {note.join(" · ")}
          </>
        )
      }
      // A line with no unit shows the number alone, never "pcs".
      amount={[
        formatQuantityValue(item.quantity, item.uom?.rounding),
        unitLabel(t, item.uom?.symbol),
      ]
        .filter(Boolean)
        .join(" ")}
      amountDetail={
        item.estimated_price
          ? `~${money(item.estimated_price, currency)}`
          : undefined
      }
    >
      {canWrite && !item.is_purchased && (
        <Button
          type="button"
          size="sm"
          variant="ghostDanger"
          onClick={onDelete}
          leftIcon={<Trash2 size={14} />}
          aria-label={t("common:a11y.deleteNamed", { name: item.name })}
          className="ml-auto flex"
        >
          {t("common:actions.delete")}
        </Button>
      )}
    </LineRow>
  );
}

/** A shopping list on a phone: what is left to buy, then what is bought. */
export function ShoppingListRows({
  pending,
  purchased,
  currency,
  canWrite,
  recipesEnabled,
  onToggle,
  onDelete,
  onAdd,
}: ShoppingListRowsProps) {
  const { t } = useTranslation("shopping_lists");
  const empty = pending.length + purchased.length === 0;
  const rowOf = (item: ShoppingListItem) => (
    <ItemRow
      key={item.id}
      item={item}
      currency={currency}
      canWrite={canWrite}
      onToggle={() => onToggle(item)}
      onDelete={() => onDelete(item)}
    />
  );

  return (
    <div className="space-y-4">
      {(empty || canWrite || pending.length > 0) && (
        <RecordFrame
          title={
            empty
              ? undefined
              : t("detail.toBuyCount", { count: pending.length })
          }
          data-testid="shopping-list-to-buy"
        >
          {empty && (
            <p className="py-3 text-sm text-on-muted">
              {t("detail.empty")}
              {canWrite &&
                `. ${t(
                  recipesEnabled
                    ? "detail.emptySubtitleRecipes"
                    : "detail.emptySubtitle",
                )}`}
            </p>
          )}
          {pending.map(rowOf)}
          {canWrite && (
            <AddRow
              label={t("detail.addItem")}
              onClick={onAdd}
              testId="shopping-list-add-row"
            />
          )}
        </RecordFrame>
      )}
      {purchased.length > 0 && (
        <RecordFrame
          title={t("detail.purchasedCount", { count: purchased.length })}
          data-testid="shopping-list-purchased"
        >
          {purchased.map(rowOf)}
        </RecordFrame>
      )}
    </div>
  );
}
