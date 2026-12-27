import { useTranslation } from "react-i18next";
import { AlertTriangle, ChevronRight, Plus } from "lucide-react";
import type { Item } from "@/types";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

interface Props {
  items: Item[];
  onAdd: (item: Item) => void;
  /** One line that opens, on a phone. */
  folded?: boolean;
}

/**
 * products physically present in the counted location but missing
 * from the stock take snapshot. The snapshot is correct by design — this
 * bar makes it loud instead of silently completing without the new goods.
 */
export default function StockTakeOutsideItemsBar({
  items,
  onAdd,
  folded = false,
}: Props) {
  const { t } = useTranslation(["stock_takes"]);
  if (items.length === 0) return null;

  const title = (
    <span className="flex items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-400">
      <AlertTriangle size={16} className="shrink-0" />
      {folded
        ? t("outsideItems.short", { count: items.length })
        : t("outsideItems.title", { count: items.length })}
    </span>
  );
  const list = (
    <ul className="space-y-1">
      {items.map((item) => (
        <li key={item.id} className="flex items-center justify-between gap-2">
          <span className="row-name text-sm text-on-secondary">
            {item.name}
          </span>
          <Button
            type="button"
            size="contentSm"
            variant="outline"
            className={cn(
              "shrink-0",
              folded ? "min-h-control-sm" : "h-control-sm md:h-8",
            )}
            onClick={() => onAdd(item)}
          >
            <Plus size={14} />
            {t("outsideItems.add")}
          </Button>
        </li>
      ))}
    </ul>
  );
  const box =
    "bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 rounded-lg";

  if (folded) {
    return (
      <details className={cn("group/outside px-3", box)}>
        <summary className="flex min-h-touch cursor-pointer list-none items-center justify-between gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 [&::-webkit-details-marker]:hidden">
          {title}
          <ChevronRight
            size={16}
            aria-hidden="true"
            className="shrink-0 text-on-muted transition-transform group-open/outside:rotate-90"
          />
        </summary>
        <div className="pb-3">{list}</div>
      </details>
    );
  }
  return (
    <div className={cn("space-y-2 p-3", box)}>
      <p>{title}</p>
      {list}
    </div>
  );
}
