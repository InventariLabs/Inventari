import { useTranslation } from "react-i18next";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { cn } from "@/lib/utils";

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
      <option value="created_at_desc">{t("sort.newest")}</option>
      <option value="created_at_asc">{t("sort.oldest")}</option>
      <option value="name_asc">{t("sort.nameAsc")}</option>
      <option value="name_desc">{t("sort.nameDesc")}</option>
      <option value="quantity_asc">{t("sort.quantityAsc")}</option>
      <option value="quantity_desc">{t("sort.quantityDesc")}</option>
      <option value="expiry_date_asc">{t("sort.expiryAsc")}</option>
      <option value="expiry_date_desc">{t("sort.expiryDesc")}</option>
    </NativeSelect>
  );
}
