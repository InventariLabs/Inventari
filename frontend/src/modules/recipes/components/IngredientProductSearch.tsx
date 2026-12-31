import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import {
  createProductTemplate,
  searchProductTemplates,
} from "@/lib/api/productTemplateOptions";
import { ProductQuickCreateSearch } from "@/modules/shared/components/ProductQuickCreateSearch";
import { useLinkIngredientTemplate } from "../hooks/useRecipes";

export interface IngredientToLink {
  ingredientId: string;
  recipeId: string;
  /** The ingredient's own name: the search opens on it, and a product created
   * from the dialog starts with it. */
  ingredientName?: string;
  /** The ingredient's unit symbol, which that product starts with. */
  uomSymbol?: string | null;
}

/**
 * The search that links an ingredient to a catalogue product.
 *
 * It also creates a product on the spot, which matters to someone who starts
 * from recipes with an empty catalogue. The new product is linked like a picked
 * one.
 */
export function IngredientProductSearch({
  ingredientId,
  recipeId,
  ingredientName,
  uomSymbol,
  onPicked,
  onLinked,
}: IngredientToLink & {
  /** Fired at the pick, before the link is saved. */
  onPicked: () => void;
  /** Fired after the link lands. */
  onLinked?: () => void;
}) {
  const { t } = useTranslation("recipes");
  const linkMutation = useLinkIngredientTemplate(recipeId);

  const handleSelect = async (templateId: string) => {
    onPicked();
    try {
      await linkMutation.mutateAsync({ ingredientId, templateId });
      toast.success(t("availability.linked_success"));
      onLinked?.();
    } catch (error) {
      toast.error(extractApiError(error, t("availability.link_failed")));
    }
  };

  return (
    <ProductQuickCreateSearch
      search={searchProductTemplates}
      createProduct={createProductTemplate}
      onSelect={(product) => void handleSelect(product.product_template_id)}
      placeholder={t("availability.link_search_placeholder")}
      testId="ingredient-link-search"
      initialQuery={ingredientName}
      defaultUomSymbol={uomSymbol}
      focusOnMount
    />
  );
}
