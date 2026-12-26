import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Check, Pencil, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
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
import type { BomLine } from "@/modules/maker/types/maker";
import type { UomCategory } from "@/types";

interface IngredientPriceEditorProps {
  templateId: string;
  /** The product's stock unit, which both prices are per; null when its card
   *  names none. */
  stockUomId: string | null;
  /** The line's unit — what the price is per when the product names no
   *  stock unit of its own. */
  lineUomId: string | null;
  /** The typed price, per the product's stock unit. */
  price: string | null;
  /**
   * Where the recipe's estimate got the line's price. The cost layers and a
   * supplier quote answer before the typed price, so the card shows theirs
   * and says when the typed one is not the one in use.
   */
  source: BomLine["price_source"];
  /** The price the estimate used, per the product's stock unit. */
  usedPrice: string | null;
  canManage: boolean;
  /** One half of it, where a screen shows the figures and the way to change
   *  them in different places. */
  part?: "figures" | "edit";
}

/**
 * What prices an ingredient line, and the price typed once on a product the
 * records do not price.
 *
 * An ingredient made an hour ago has no cost layer and no supplier quote, so
 * the formula's cost reads as zero and its margin says nothing — the first
 * question a craft producer asks. The price is the product's, not the line's:
 * two formulas that share the ingredient share what it costs, so it is saved
 * against the product rather than the formula on screen.
 *
 * Prices are held per the product's stock unit, which may not be the line's
 * (a line in grams of a product kept in kilograms, or in bags). It is asked
 * and shown the way a price is known — 4 zł for 1 kg, not 0.004 zł a gram —
 * and converted into the stock unit through the units' factors.
 *
 * A price is offered only where nothing prices the line: next to a stock
 * cost or a supplier's quote the typed one would not be used, and a line
 * costed from the ingredient's own recipe never asks for it.
 */
export function IngredientPriceEditor({
  templateId,
  stockUomId: productStockUomId,
  lineUomId,
  price,
  source,
  usedPrice,
  canManage,
  part,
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
      <div className="contents" data-holds-input>
        <TypedPriceForm
          templateId={templateId}
          stockUomId={ready ? stockUomId : undefined}
          shownUomId={shownUom?.id ?? null}
          shownRate={shownRate}
          categories={categories}
          currency={currency}
          onClose={() => setEditing(false)}
        />
      </div>
    );
  }

  /** A price held per stock unit, as the card says it: per the shown unit. */
  const perShownUnit = (held: string | null) => {
    const rate = ratePerUnit(held ?? "", "1", stockUom, shownUom);
    const figure = formatUnitPrice(rate ?? held, currency, i18n.language);
    return shownUom && rate !== null
      ? t("common:priceForAmount.perUnit", {
          price: figure,
          unit: unitLabel(t, shownUom.symbol),
        })
      : figure;
  };
  const answeredBy = answeredByText(t, source, () => perShownUnit(usedPrice));
  const unpriced = !source || source === "unknown";

  const offersEdit = part !== "figures" && canManage && (hasPrice || unpriced);
  const showsFigures = part !== "edit" && ready;
  if (part === "edit" && !offersEdit) return null;

  return (
    <span
      className={cn(
        "inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-xs",
        part === "figures" ? "text-left" : "justify-end text-right",
      )}
    >
      {answeredBy !== null && showsFigures && (
        <span
          className="tabular-nums text-on-secondary"
          data-testid="maker-ingredient-used-price"
        >
          {answeredBy}
        </span>
      )}
      {hasPrice && showsFigures && (
        <TypedPrice figure={perShownUnit(price)} source={source} />
      )}
      {offersEdit && (
        <EditPriceButton hasPrice={hasPrice} onClick={() => setEditing(true)} />
      )}
    </span>
  );
}

/**
 * What prices the line other than the typed price, which has a row of its own.
 */
function answeredByText(
  t: TFunction<"maker">,
  source: BomLine["price_source"],
  used: () => string,
): string | null {
  if (source === "layers") {
    return t("composition.priceFromStock", { price: used() });
  }
  if (source === "supplier") {
    return t("composition.priceFromSupplier", { price: used() });
  }
  return source === "recipe" ? t("composition.priceFromOwnBom") : null;
}

/** The way to type a price, or to change the one typed. */
function EditPriceButton({
  hasPrice,
  onClick,
}: {
  hasPrice: boolean;
  onClick: () => void;
}) {
  const { t } = useTranslation("maker");
  const label = hasPrice
    ? t("composition.editPrice")
    : t("composition.setPrice");
  return (
    <Button
      size="sm"
      variant="ghost"
      onClick={onClick}
      className="text-on-muted"
      aria-label={label}
      title={t("composition.typedPriceHint")}
      data-testid="maker-ingredient-price-edit"
    >
      <Pencil size={12} />
      <span className="ml-1">{label}</span>
    </Button>
  );
}

/** The product's typed price, and why it is not the one used when it is not. */
function TypedPrice({
  figure,
  source,
}: {
  figure: string;
  source: BomLine["price_source"];
}) {
  const { t } = useTranslation("maker");
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1">
      <span
        className="tabular-nums text-on-secondary"
        data-testid="maker-ingredient-typed-price"
      >
        {t("composition.typedPrice")}: {figure}
      </span>
      {source !== "typed" && (
        <span
          className="text-on-muted"
          data-testid="maker-ingredient-typed-price-unused"
          title={t("composition.typedPriceHint")}
        >
          ·{" "}
          {source === "recipe"
            ? t("composition.typedPriceUnusedOwnBom")
            : t("composition.typedPriceUnused")}
        </span>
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
    // An amount of nothing, or in no unit, has no price; the field says so
    // under itself.
    if (unitPrice === undefined) return;
    try {
      await setPrice.mutateAsync({ templateId, unitPrice });
      onClose();
      toast.success(t("composition.priceSaved"));
    } catch (err) {
      toast.error(extractApiError(err, t("composition.priceSaveFailed")));
    }
  }

  const actions = (
    <>
      <Button
        size="icon"
        variant="ghost"
        onClick={() => void save()}
        disabled={setPrice.isPending}
        aria-label={t("common:actions.save")}
        data-testid="maker-ingredient-price-save"
      >
        <Check size={14} className="text-accent-600" />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        onClick={onClose}
        aria-label={t("common:actions.cancel")}
      >
        <X size={14} />
      </Button>
    </>
  );
  if (stockUomId === undefined) {
    return (
      <span className="flex items-center gap-1">
        <span className="text-xs text-on-muted">
          {t("common:messages.loading")}
        </span>
        {actions}
      </span>
    );
  }
  return (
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
      actions={actions}
    />
  );
}

/**
 * The price a draft saves, per the product's stock unit: `null` clears it,
 * `undefined` is no price at all (an amount of nothing, or in no unit).
 */
function stockUnitPrice(
  draft: PriceForAmount,
  categories: UomCategory[] | undefined,
  stockUomId: string | null,
): string | null | undefined {
  const paid = draft.paid.trim();
  if (paid === "") return null;
  if (draft.uomId === "") return undefined;
  const picked = findUom(categories, draft.uomId);
  const stock = findUom(categories, stockUomId);
  return ratePerUnit(paid, draft.amount, picked, stock) ?? undefined;
}
