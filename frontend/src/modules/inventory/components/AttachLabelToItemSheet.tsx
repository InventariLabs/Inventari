import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Package } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { QueryError } from "@/components/ui/QueryResult";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { useDebounce, useLocationsById } from "@/module-sdk";
import { useItemSearch } from "@/modules/inventory/hooks/useItems";
import { useAssignLabelToItem } from "@/hooks/useAssignLabelToItem";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { formatDate } from "@/utils/formatters";
import { getStorageLocationPath } from "@/utils/helpers";

interface Props {
  /** The free label in the reader's hand. */
  labelCode: string;
  onClose: () => void;
  onAttached: () => void;
}

/**
 * A blank label scanned for a product already in the inventory: picking the product
 * makes the label its code. Labelled products are left out, since rebinding would free
 * the first sticker. A product is often several rows (shelves, batches, holds) and a
 * label names one, so each row shows place, expiry and quantity.
 */
export function AttachLabelToItemSheet({
  labelCode,
  onClose,
  onAttached,
}: Props) {
  const { t } = useTranslation(["labels", "common"]);
  const [query, setQuery] = useState("");
  const search = useDebounce(query.trim(), 250);
  const { data, isFetching, isError, error, refetch } = useItemSearch(search);
  const assign = useAssignLabelToItem();

  const candidates = (data?.items ?? []).filter((item) => !item.label_code);
  // Only the places of the rows on screen.
  const { byId: places } = useLocationsById(
    candidates.map((item) => item.location_id),
  );
  const rows = candidates.map((item) => {
    const expiry = item.effective_expiry_date;
    const marks = [
      item.serial_number,
      getStorageLocationPath(
        places.get(item.location_id ?? ""),
        item.shelf_location,
      ),
      expiry
        ? t("labels:attachToItem.expires", { date: formatDate(expiry) })
        : "",
      formatQuantityLocalized(t, item.quantity, item.uom?.symbol),
    ].filter(Boolean);
    return { item, text: marks.join(" • ") };
  });
  // Rows that still read the same (two receipts into one place, say) get the tail of
  // their id.
  const ties = new Map<string, number>();
  for (const { item, text } of rows) {
    const key = `${item.name}|${text}`;
    ties.set(key, (ties.get(key) ?? 0) + 1);
  }

  const attach = (itemId: string, name: string) =>
    assign.mutate(
      { shortCode: labelCode, itemId },
      {
        onSuccess: () => {
          toast.success(
            t("labels:attachToItem.success", { code: labelCode, name }),
          );
          onAttached();
        },
      },
    );

  return (
    <Sheet
      open
      onClose={onClose}
      // Opened over the quick-add form on the same tier; of equal layers the later one
      // is on top.
      zIndex="confirm"
      aria-label={t("labels:attachToItem.title")}
    >
      <SheetHeader title={t("labels:attachToItem.title")} onClose={onClose} />
      <SheetBody className="p-5 space-y-4">
        <p className="text-sm text-on-secondary">
          {t("labels:attachToItem.pickItemHint")}{" "}
          <span className="font-mono font-semibold">{labelCode}</span>
        </p>
        <Input
          data-search-field
          autoFocus
          aria-label={t("labels:attachToItem.searchPlaceholder")}
          placeholder={t("labels:attachToItem.searchPlaceholder")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {isError ? (
          <QueryError error={error} onRetry={() => void refetch()} />
        ) : isFetching ? (
          <Loader2 className="animate-spin text-on-muted" size={18} />
        ) : search && candidates.length === 0 ? (
          <p className="text-sm text-on-muted">
            {t("labels:attachToItem.noResults")}
          </p>
        ) : (
          <ul className="space-y-1">
            {rows.map(({ item, text }) => {
              const twin =
                (ties.get(`${item.name}|${text}`) ?? 0) > 1
                  ? `#${item.id.slice(-6)}`
                  : "";
              return (
                <li key={item.id}>
                  <Button
                    variant="ghost"
                    size="content"
                    className="w-full justify-start gap-3 py-2 text-left whitespace-normal"
                    disabled={assign.isPending}
                    onClick={() => attach(item.id, item.name)}
                  >
                    <Package size={16} className="text-on-muted shrink-0" />
                    <span className="row-name flex flex-col items-start">
                      <span>{item.name}</span>
                      <span className="text-sm text-on-secondary">
                        {text}
                        {twin && (
                          <>
                            {" "}
                            <span className="ml-2 font-mono">{twin}</span>
                          </>
                        )}
                      </span>
                    </span>
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button variant="outline" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
