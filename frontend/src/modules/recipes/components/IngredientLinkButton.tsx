import { extractApiError } from "@/lib/errors";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { ProductQuickCreateSearch } from "@/modules/shared/components/ProductQuickCreateSearch";
import { InlinePopover } from "./InlinePopover";
import {
  createProductTemplate,
  searchProductTemplates,
} from "@/lib/api/productTemplateOptions";
import { useLinkIngredientTemplate } from "../hooks/useRecipes";

interface Props {
  ingredientId: string;
  recipeId: string;
  /** The ingredient's own name: the search opens on it, and a product created
   * from the dialog starts with it. */
  ingredientName?: string;
  /** The ingredient's unit symbol, which that product starts with. */
  uomSymbol?: string | null;
  /** Full weight when linking is all the row can offer, quiet when the row
   * already says something useful. */
  primary?: boolean;
  /** The words at every width, where the button has a line of its own. */
  labelled?: boolean;
  /** One word at every width, on an ingredient's row: the full words leave no
   * room for the name, on a phone or in the recipe's ingredient column. */
  short?: boolean;
  /** Fired after the link lands: the picking sheet re-reads its session. */
  onLinked?: () => void;
}

/**
 * Attach a recipe ingredient to a catalogue product by hand, for wording that
 * name matching can do nothing with ("Włoszczyzna" is a bundle of vegetables,
 * not a product).
 *
 * The shared product search also creates a product on the spot, which matters
 * to someone who starts from recipes with an empty catalogue. The new product
 * is linked like a picked one.
 */
export default function IngredientLinkButton({
  ingredientId,
  recipeId,
  ingredientName,
  uomSymbol,
  primary = false,
  labelled = false,
  short = false,
  onLinked,
}: Props) {
  const { t } = useTranslation("recipes");
  const [open, setOpen] = useState(false);
  const linkMutation = useLinkIngredientTemplate(recipeId);
  // The visible words are the same on every ingredient; the name read out says
  // which one this links.
  const linkName = ingredientName
    ? t("availability.link_to_product_for", { name: ingredientName })
    : t("availability.link_to_product");

  const handleSelect = async (templateId: string) => {
    setOpen(false);
    try {
      await linkMutation.mutateAsync({ ingredientId, templateId });
      toast.success(t("availability.linked_success"));
      onLinked?.();
    } catch (error) {
      toast.error(extractApiError(error, t("availability.link_failed")));
    }
  };

  return (
    <InlinePopover
      open={open}
      onOpenChange={setOpen}
      label={t("availability.link_to_product")}
      className="w-64"
      trigger={
        <Button
          type="button"
          variant="ghost"
          size="contentSm"
          className={`gap-1 rounded px-1 py-1 text-xs whitespace-nowrap hover:bg-primary-50 shrink-0 ${
            primary ? "text-on-primary" : "text-on-muted"
          }`}
          aria-label={linkName}
          title={linkName}
        >
          <Link2 size={16} />
          {short ? (
            <span>{t("availability.link_short")}</span>
          ) : (
            // Icon-only below sm, so the ingredient name keeps its width.
            <span className={labelled ? undefined : "hidden sm:inline"}>
              {t("availability.link_to_product")}
            </span>
          )}
        </Button>
      }
    >
      <>
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs font-medium text-on">
            {t("availability.link_to_product")}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="inline"
            onClick={() => setOpen(false)}
            aria-label={t("common:a11y.close")}
            className="p-0.5 rounded text-on-muted hover:text-on-secondary"
          >
            <X size={16} />
          </Button>
        </div>
        <ProductQuickCreateSearch
          search={searchProductTemplates}
          createProduct={createProductTemplate}
          onSelect={(product) => void handleSelect(product.product_template_id)}
          placeholder={t("availability.link_search_placeholder")}
          testId="ingredient-link-search"
          initialQuery={ingredientName}
          defaultUomSymbol={uomSymbol}
        />
      </>
    </InlinePopover>
  );
}
