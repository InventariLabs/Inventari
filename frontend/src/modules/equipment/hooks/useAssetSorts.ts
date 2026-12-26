import { useTranslation } from "react-i18next";

/** The orders the asset list can stand in, as `key:direction`, with their words. */
export function useAssetSorts() {
  const { t } = useTranslation("equipment");
  return [
    { value: "created_at:desc", label: t("list.sort.newest") },
    { value: "created_at:asc", label: t("list.sort.oldest") },
    { value: "name:asc", label: t("list.sort.name") },
    { value: "warranty_until:asc", label: t("list.sort.warranty") },
    { value: "location:asc", label: t("list.sort.location") },
    { value: "purchase_price:desc", label: t("list.sort.price") },
  ];
}
