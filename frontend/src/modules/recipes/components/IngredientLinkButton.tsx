import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { InlinePopover } from "./InlinePopover";
import {
  IngredientProductSearch,
  type IngredientToLink,
} from "./IngredientProductSearch";

interface Props extends IngredientToLink {
  /** Full weight when linking is all the row can offer, quiet when the row
   * already says something useful. */
  primary?: boolean;
  /** The words at every width, where the button has a line of its own. */
  labelled?: boolean;
  /** Fired after the link lands: the picking sheet re-reads its session. */
  onLinked?: () => void;
}

/**
 * Attach a recipe ingredient to a catalogue product by hand, for wording that
 * name matching can do nothing with ("Włoszczyzna" is a bundle of vegetables,
 * not a product).
 */
export default function IngredientLinkButton({
  ingredientId,
  recipeId,
  ingredientName,
  uomSymbol,
  primary = false,
  labelled = false,
  onLinked,
}: Props) {
  const { t } = useTranslation("recipes");
  const [open, setOpen] = useState(false);
  // The visible words are the same on every ingredient; the name read out says
  // which one this links.
  const linkName = ingredientName
    ? t("availability.link_to_product_for", { name: ingredientName })
    : t("availability.link_to_product");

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
          {/* Icon-only below sm, so the ingredient name keeps its width. */}
          <span className={labelled ? undefined : "hidden sm:inline"}>
            {t("availability.link_to_product")}
          </span>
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
        <IngredientProductSearch
          ingredientId={ingredientId}
          recipeId={recipeId}
          ingredientName={ingredientName}
          uomSymbol={uomSymbol}
          onPicked={() => setOpen(false)}
          onLinked={onLinked}
        />
      </>
    </InlinePopover>
  );
}
