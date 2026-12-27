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
 * The product list's sort control. `held` (archive, empty list) keeps its room but
 * hidden and unreachable, or the Active / Archived tabs sharing the row would move
 * under the pointer; below `sm:` the row wraps, so it takes none.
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
    /* Eight options need no search box, nor the width of a 1920px screen. */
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
