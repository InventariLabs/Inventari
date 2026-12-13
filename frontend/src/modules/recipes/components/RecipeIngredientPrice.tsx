import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Coins, Pencil } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatUnitPrice } from "@/utils/formatters";
import { PriceForAmountInput } from "@/modules/shared/components/PriceForAmountInput";
import { findUom, useUoms } from "@/modules/shared/hooks/useUoms";
import type { IngredientDraft } from "./RecipeIngredientRow";

interface RecipeIngredientPriceProps {
  ing: IngredientDraft;
  onUpdate: (
    key: number,
    field: keyof IngredientDraft,
    value: IngredientDraft[keyof IngredientDraft],
  ) => void;
  /**
   * The measure the conversion table states this line's household unit in.
   * A tablespoon of flour is grams, so the price is asked per kilogram even
   * though the line itself is written in tablespoons; without a row the
   * price is asked in the line's own unit.
   */
  measureUomId?: string | null;
}

/**
 * The ingredient's own price, for the cost of a recipe no stock prices.
 *
 * Asked the way it is known — what was paid for how much of which unit — and
 * kept as the rate per the unit picked: `price` per `price_uom_id`, which the
 * cost estimate converts the line's quantity into. The unit belongs to the
 * price, so writing the line in another unit leaves it where it is. A price
 * with no unit of its own reads per the line's.
 */
export function RecipeIngredientPrice({
  ing,
  onUpdate,
  measureUomId,
}: RecipeIngredientPriceProps) {
  const { t, i18n } = useTranslation(["recipes", "common"]);
  const currentCurrency = useOrganizationCurrency();
  const { data: categories } = useUoms();
  const [editing, setEditing] = useState(false);

  const priced = ing.price !== "";
  // The amount belongs to the currency it was typed in: a price saved before
  // the organization changed currency is not the new currency's amount, and
  // reading it under the new one relabels it. A row stored without a
  // currency was read in the organization's when it was written.
  const storedCurrency = ing.price_currency ?? currentCurrency;
  const quotedIn = ing.price_uom_id ?? (priced ? ing.uom_id : null) ?? null;
  const baseUomId = measureUomId ?? ing.uom_id ?? null;
  const formerCurrency =
    priced &&
    ing.price_currency &&
    currentCurrency &&
    ing.price_currency !== currentCurrency
      ? ing.price_currency
      : null;
  const stopOnKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === "Escape") setEditing(false);
  };

  if (priced && !editing) {
    const price = formatUnitPrice(ing.price, storedCurrency, i18n.language);
    const symbol =
      findUom(categories, quotedIn)?.symbol ??
      (quotedIn === ing.uom_id ? ing.uom_symbol : null);
    return (
      <div className="flex items-center gap-1 shrink-0">
        <Coins size={11} className="text-success-500 shrink-0" />
        <span className="text-xs text-on-secondary tabular-nums">
          {symbol
            ? t("common:priceForAmount.perUnit", {
                price,
                unit: unitLabel(t, symbol),
              })
            : price}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="inline"
          onClick={() => setEditing(true)}
          className="p-0.5 rounded text-on-muted hover:text-primary-500"
          aria-label={t("form.ingredient_price_label")}
        >
          <Pencil size={16} />
        </Button>
      </div>
    );
  }

  return (
    // Focus anywhere in the field holds it open, so the first figure typed
    // into an empty price does not swap the field for its read-only line.
    <div
      className="flex flex-wrap items-center gap-1"
      onFocus={() => setEditing(true)}
    >
      <Coins size={11} className="text-success-500 shrink-0" />
      <PriceForAmountInput
        baseUomId={baseUomId}
        uomId={quotedIn}
        initialRate={ing.price}
        // A number typed here is money of the organization's current
        // currency, and its save moves the line to it.
        currency={currentCurrency}
        label={t("form.ingredient_price_label")}
        focusOnOpen={editing}
        onKeyDown={stopOnKey}
        onChange={({ rate, uomId }) => {
          onUpdate(ing._key, "price", rate ?? "");
          onUpdate(ing._key, "price_uom_id", uomId);
          onUpdate(ing._key, "price_currency", currentCurrency ?? null);
        }}
      />
      {editing && (
        <Button
          type="button"
          variant="ghost"
          size="inline"
          onClick={() => setEditing(false)}
          className="p-0.5 rounded text-primary-500 hover:text-primary-700"
          aria-label={t("common:a11y.confirm")}
        >
          <Check size={16} />
        </Button>
      )}
      {formerCurrency && (
        <p className="basis-full text-xs text-on-warning">
          {t("form.ingredient_price_currency_hint", {
            stored: formerCurrency,
            current: currentCurrency,
          })}
        </p>
      )}
    </div>
  );
}
