import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { ClipboardList } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useCanManage } from "@/hooks/useCanWrite";
import { useBomSummary } from "@/modules/maker/hooks/useBom";
import type { ProductOption } from "@/modules/maker/api/products";
import type { RecipeCatalogLocationState } from "@/modules/maker/types/maker";
import type { Item } from "@/types";

interface BoMEntrySlotProps {
  data?: {
    item?: Item;
    requestLeave?: (go: () => void) => void;
  };
}

/** The item's product, in the shape the create sheet wants. */
function toProductOption(item: Item, templateId: string): ProductOption {
  return {
    product_template_id: templateId,
    name: item.name,
    // The catalogue entry carries the SKU; the record itself has none.
    sku: item.template?.sku ?? null,
    barcode: item.barcode ?? null,
    brand: item.brand ?? null,
    uom_id: item.uom_id ?? null,
    uom_symbol: item.uom?.symbol ?? null,
    image_url: item.image_url ?? null,
    is_stub: false,
  };
}

/**
 * The `item_edit_extra` button to the product's default recipe card, or to the
 * new recipe page with this product chosen when it has no formula yet.
 */
export function BoMEntrySlot({ data }: BoMEntrySlotProps) {
  const { t } = useTranslation("maker");
  const navigate = useNavigate();
  const item = data?.item;
  const templateId = item?.template_id;
  const canManage = useCanManage("maker");
  const { data: summary } = useBomSummary(templateId ?? undefined);
  if (!templateId || !item) return null;

  const entry = summary?.items.find((i) => i.template_id === templateId);
  const recipeId = entry?.default_recipe_id;
  // Creating a formula needs `maker:manage`, opening one does not.
  if (!recipeId && !canManage) return null;
  const state: RecipeCatalogLocationState = {
    createRecipeFor: toProductOption(item, templateId),
  };

  // This leaves the item form, so the host decides whether unsaved typing is
  // worth a question.
  const go = () =>
    navigate(recipeId ? `/maker/recipes/${recipeId}` : "/maker/recipes/new", {
      state: recipeId ? undefined : state,
    });

  return (
    <div className="mt-3">
      <Button
        variant="outline"
        size="sm"
        type="button"
        data-testid="maker-bom-entry-link"
        onClick={() => (data?.requestLeave ? data.requestLeave(go) : go())}
      >
        <ClipboardList size={16} />
        {recipeId
          ? canManage
            ? t("bomEntry.editRecipe")
            : t("bomEntry.openRecipe")
          : t("bomEntry.createRecipe")}
      </Button>
    </div>
  );
}

export default BoMEntrySlot;
