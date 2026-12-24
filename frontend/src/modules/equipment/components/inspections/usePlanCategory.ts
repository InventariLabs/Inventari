import { useTranslation } from "react-i18next";
import { useAllCategories } from "@/modules/shared/hooks/useCategories";
import { getCategoryLabel } from "@/modules/equipment/components/assetUtils";

/** A plan's category by the name the reader sees, else the stored one. */
export function usePlanCategory() {
  const { t } = useTranslation("equipment");
  const { data: categories } = useAllCategories();
  return (categoryId: string, storedName: string | null) => {
    const category = categories?.find((c) => c.id === categoryId);
    return category
      ? getCategoryLabel(t, { code: category.code, name: category.name })
      : (storedName ?? "");
  };
}
