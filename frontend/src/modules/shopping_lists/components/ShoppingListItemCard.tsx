import { useTranslation } from "react-i18next";
import { CheckCircle, Circle, Package, Trash2, Zap } from "lucide-react";
import type { ShoppingListItem } from "@/modules/shopping_lists/types/shopping";
import Button from "@/components/ui/Button";
import { useMoney } from "@/hooks/useMoney";
import { formatQuantityValue } from "@/utils/formatters";
import { useShoppingNote } from "@/modules/shopping_lists/hooks/useShoppingNote";
import { tickId } from "@/modules/shopping_lists/hooks/useTickFocus";
import { unitLabel } from "@/lib/i18nHelpers";

interface ShoppingListItemCardProps {
  item: ShoppingListItem;
  currency?: string;
  onToggle: () => void;
  onDelete: () => void;
  /** Whether ticking the item off and removing it are offered. */
  canWrite?: boolean;
}

const priorityColors: Record<number, string> = {
  0: "border-transparent",
  1: "border-amber-400 bg-amber-50/30",
  2: "border-red-500/50 bg-red-50 shadow-md shadow-red-100/50",
};

export function ShoppingListItemCard({
  item,
  currency,
  onToggle,
  onDelete,
  canWrite = true,
}: ShoppingListItemCardProps) {
  const { t } = useTranslation(["shopping_lists", "common"]);
  const money = useMoney();
  const parts = useShoppingNote(item);

  return (
    <div
      className={`group relative bg-surface-card rounded-2xl shadow-sm border transition-all active:scale-[0.98] ${
        item.is_purchased
          ? "opacity-50 grayscale border-border"
          : `border-white hover:border-primary-100 ${priorityColors[item.priority] || "border-white"}`
      }`}
    >
      {item.priority === 2 && !item.is_purchased && (
        <div className="absolute -top-2 -right-2 bg-red-600 text-white p-1.5 rounded-lg shadow-lg z-10">
          <Zap size={14} fill="currentColor" />
        </div>
      )}
      <div className="flex items-center p-4 gap-4">
        {canWrite ? (
          <Button
            id={tickId(item.id)}
            data-testid="purchase-checkbox"
            size="icon"
            variant={item.is_purchased ? "default" : "outline"}
            onClick={onToggle}
            aria-label={t("shopping_lists:detail.purchasedNamed", {
              name: item.name,
            })}
            aria-pressed={item.is_purchased}
            className={`shrink-0 rounded-full ${item.is_purchased ? "bg-accent-500" : ""}`}
          >
            {item.is_purchased ? (
              <CheckCircle
                size={24}
                className="max-md:size-5 max-md:stroke-[1.75]"
              />
            ) : (
              <Circle
                size={24}
                className="max-md:size-5 max-md:stroke-[1.75]"
              />
            )}
          </Button>
        ) : (
          /* Not a control any more, but still the answer to "is this one
             bought?" — the mark carries the state either way. */
          <span
            className="shrink-0 text-on-muted"
            role="img"
            aria-label={
              item.is_purchased
                ? t("shopping_lists:detail.purchasedNamed", { name: item.name })
                : t("shopping_lists:detail.toBuyNamed", { name: item.name })
            }
          >
            {item.is_purchased ? (
              <CheckCircle
                size={24}
                className="max-md:size-5 max-md:stroke-[1.75]"
              />
            ) : (
              <Circle
                size={24}
                className="max-md:size-5 max-md:stroke-[1.75]"
              />
            )}
          </span>
        )}
        <div
          className="flex-1 min-w-0"
          onClick={canWrite ? onToggle : undefined}
        >
          <div
            className={`row-name font-semibold text-on ${item.is_purchased ? "line-through opacity-50" : ""}`}
          >
            {item.name}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[10px] font-medium text-on-muted uppercase tracking-tighter">
            {/* `normal-case` because a unit symbol is not a word: the row's
                uppercase turned "500 g" into "500 G", which is 500 giga-. */}
            {/* A line with no unit shows the number alone, never "pcs". An
                ingredient the recipe records without a measure reaches the
                list without one — the backend stopped borrowing the
                product's unit — and printing "pcs" here put back the unit
                that was removed one screen earlier. */}
            <span className="flex items-center gap-1 normal-case">
              <Package size={10} />
              {formatQuantityValue(item.quantity, item.uom?.rounding)}{" "}
              {unitLabel(t, item.uom?.symbol)}
            </span>
            {item.estimated_price && (
              <span className="text-primary-600 normal-case">
                ~{money(item.estimated_price, currency)}
              </span>
            )}
          </div>
        </div>
        {!item.is_purchased && canWrite && (
          <Button
            size="icon"
            variant="ghostDanger"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            aria-label={t("common:a11y.deleteNamed", { name: item.name })}
          >
            <Trash2 size={18} />
          </Button>
        )}
      </div>
      {parts.length > 0 && !item.is_purchased && (
        <div className="mx-4 mb-4 p-2 bg-primary-50 rounded-xl text-[10px] text-primary-700 dark:text-primary-500 italic dark:bg-primary-500/10 border border-primary-100 dark:border-primary-500/20 leading-relaxed">
          {parts.join(" · ")}
        </div>
      )}
    </div>
  );
}
