import { useTranslation } from "react-i18next";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { cn } from "@/lib/utils";
import type { TranslateFn } from "@/types/i18n";

/** The orders the product list offers, as a desktop and a phone name them. */
export function itemSortOptions(t: TranslateFn) {
  return [
    { value: "created_at_desc", label: t("items:sort.newest") },
    { value: "created_at_asc", label: t("items:sort.oldest") },
    { value: "name_asc", label: t("items:sort.nameAsc") },
    { value: "name_desc", label: t("items:sort.nameDesc") },
    { value: "quantity_asc", label: t("items:sort.quantityAsc") },
    { value: "quantity_desc", label: t("items:sort.quantityDesc") },
    { value: "expiry_date_asc", label: t("items:sort.expiryAsc") },
    { value: "expiry_date_desc", label: t("items:sort.expiryDesc") },
  ];
}

/**
 * The product list's sort control. Held, it does not apply to the view on
 * show (the archive, an empty list) and only keeps its room, unseen and out of
 * reach: the Active / Archived tabs share its row, so without it they would
 * move under the pointer. Below `sm:` the row wraps, so it takes no room there.
 */
export function ItemsSortSelect({
  held = false,
  value,
  onChange,
}: {
  held?: boolean;
  value?: string;
  onChange?: (value: string) => void;
}) {
  const { t } = useTranslation("items");
  return (
    /* Eight options do not need a search box, but they do not need the full
       width of a 1920px screen either. */
    <NativeSelect
      wrapperClassName={cn(
        "w-fit max-w-xs",
        held && "hidden sm:block sm:invisible",
      )}
      disabled={held}
      aria-hidden={held || undefined}
      aria-label={t("sort.label")}
      className="text-xs"
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
    >
      {itemSortOptions(t).map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </NativeSelect>
  );
}
