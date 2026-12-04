import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Pencil, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { extractApiError } from "@/lib/errors";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatUnitPrice } from "@/utils/formatters";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import {
  PriceForAmountInput,
  type PriceForAmount,
} from "@/modules/shared/components/PriceForAmountInput";
import { findUom, useUoms } from "@/modules/shared/hooks/useUoms";
import { defaultPriceUnit, ratePerUnit } from "@/modules/shared/lib/priceRate";
import { useSetIngredientPrice } from "@/modules/maker/hooks/useRecipes";
import type { UomCategory } from "@/types";

interface IngredientPriceEditorProps {
  templateId: string;
  /** The product's stock unit, which the typed price is per; null when its
   *  card names none. */
  stockUomId: string | null;
  /** The line's unit — what the price is per when the product names no
   *  stock unit of its own. */
  lineUomId: string | null;
  /** The typed price, per the product's stock unit. */
  price: string | null;
  /**
   * Whether the estimate actually priced the line with the typed price.
   * The cost layers and a supplier quote answer first, so the card says when
   * the number it shows is not the one in use.
   */
  inUse: boolean;
  canManage: boolean;
}

/**
 * The price typed once on a product the records do not price.
 *
 * An ingredient made an hour ago has no cost layer and no supplier quote, so
 * the formula's cost reads as zero and its margin says nothing — the first
 * question a craft producer asks. The price is the product's, not the line's:
 * two formulas that share the ingredient share what it costs, so it is saved
 * against the product rather than the formula on screen.
 *
 * It is stored per the product's stock unit, which may not be the line's
 * (a line in grams of a product kept in kilograms, or in bags). It is asked
 * and shown the way a price is known — 4 zł for 1 kg, not 0.004 zł a gram —
 * and converted into the stock unit through the units' factors.
 */
export function IngredientPriceEditor({
  templateId,
  stockUomId: productStockUomId,
  lineUomId,
  price,
  inUse,
  canManage,
}: IngredientPriceEditorProps) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  const { data: categories, isError: unitsFailed } = useUoms();
  const [editing, setEditing] = useState(false);

  const hasPrice = price !== null && price !== "" && Number(price) >= 0;
  // A product whose card names no unit is costed in the line's own unit.
  const stockUomId = productStockUomId ?? lineUomId;
  const stockUom = findUom(categories, stockUomId);
  const shownUom = defaultPriceUnit(categories, stockUomId) ?? stockUom;
  // The stored rate restated per the unit it is shown in; null without one.
  const shownRate = ratePerUnit(price ?? "", "1", stockUom, shownUom);
  const ready = categories !== undefined || unitsFailed;

  if (editing) {
    return (
      <TypedPriceForm
        templateId={templateId}
        stockUomId={ready ? stockUomId : undefined}
        shownUomId={shownUom?.id ?? null}
        shownRate={shownRate}
        categories={categories}
        currency={currency}
        onClose={() => setEditing(false)}
      />
    );
  }

  const figure = formatUnitPrice(shownRate ?? price, currency, i18n.language);
  return (
    <span className="inline-flex items-center gap-1 text-xs">
      {hasPrice && ready ? (
        <span className="inline-flex flex-wrap items-center gap-1">
          <span
            className="tabular-nums text-on-secondary"
            data-testid="maker-ingredient-typed-price"
          >
            {t("composition.typedPrice")}:{" "}
            {shownUom && shownRate !== null
              ? t("common:priceForAmount.perUnit", {
                  price: figure,
                  unit: unitLabel(t, shownUom.symbol),
                })
              : figure}
          </span>
          {!inUse && (
            <span
              className="text-on-muted"
              data-testid="maker-ingredient-typed-price-unused"
              title={t("composition.typedPriceHint")}
            >
              · {t("composition.typedPriceUnused")}
            </span>
          )}
        </span>
      ) : null}
      {canManage && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setEditing(true)}
          className="text-on-muted"
          aria-label={
            hasPrice ? t("composition.editPrice") : t("composition.setPrice")
          }
          title={t("composition.typedPriceHint")}
          data-testid="maker-ingredient-price-edit"
        >
          <Pencil size={12} />
          <span className="ml-1">
            {hasPrice ? t("composition.editPrice") : t("composition.setPrice")}
          </span>
        </Button>
      )}
    </span>
  );
}

interface TypedPriceFormProps {
  templateId: string;
  /** The unit the price is saved per; `undefined` while the units load. */
  stockUomId: string | null | undefined;
  /** The unit the price is asked in first, and `shownRate` is per. */
  shownUomId: string | null;
  shownRate: string | null;
  categories: UomCategory[] | undefined;
  currency: string | undefined;
  onClose: () => void;
}

/** The typed price being edited: asked per any unit, saved per stock unit. */
function TypedPriceForm({
  templateId,
  stockUomId,
  shownUomId,
  shownRate,
  categories,
  currency,
  onClose,
}: TypedPriceFormProps) {
  const { t } = useTranslation("maker");
  const setPrice = useSetIngredientPrice();
  const [draft, setDraft] = useState<PriceForAmount | null>(null);

  async function save() {
    if (draft === null) return onClose();
    const unitPrice = stockUnitPrice(draft, categories, stockUomId ?? null);
    // An amount of nothing has no price; the field says so under itself.
    if (unitPrice === undefined) return;
    try {
      await setPrice.mutateAsync({ templateId, unitPrice });
      onClose();
      toast.success(t("composition.priceSaved"));
    } catch (err) {
      toast.error(extractApiError(err, t("composition.priceSaveFailed")));
    }
  }

  return (
    <span className="flex flex-wrap items-center justify-end gap-1">
      {stockUomId !== undefined ? (
        <PriceForAmountInput
          baseUomId={stockUomId}
          uomId={draft?.uomId ?? shownUomId}
          initialRate={shownRate ?? ""}
          currency={currency}
          label={t("composition.typedPrice")}
          paidTestId="maker-ingredient-price-input"
          focusOnOpen
          onChange={setDraft}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save();
            if (e.key === "Escape") onClose();
          }}
        />
      ) : (
        <span className="text-xs text-on-muted">
          {t("common:messages.loading")}
        </span>
      )}
      <Button
        size="sm"
        variant="ghost"
        onClick={() => void save()}
        disabled={setPrice.isPending}
        aria-label={t("common:actions.save")}
        data-testid="maker-ingredient-price-save"
      >
        <Check size={14} className="text-accent-600" />
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={onClose}
        aria-label={t("common:actions.cancel")}
      >
        <X size={14} />
      </Button>
    </span>
  );
}

/**
 * The price a draft saves, per the product's stock unit: `null` clears it,
 * `undefined` is no price at all (an amount of nothing).
 */
function stockUnitPrice(
  draft: PriceForAmount,
  categories: UomCategory[] | undefined,
  stockUomId: string | null,
): string | null | undefined {
  const paid = draft.paid.trim();
  if (paid === "") return null;
  const picked = findUom(categories, draft.uomId);
  const stock = findUom(categories, stockUomId);
  return ratePerUnit(paid, draft.amount, picked, stock) ?? undefined;
}
