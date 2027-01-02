import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import { useCanWrite } from "@/hooks/useCanWrite";
import { unitLabel } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import type { IngredientAvailability } from "@/modules/recipes/types/core";
import { useUoms } from "@/modules/shared/hooks/useUoms";
import type { UomCategory } from "@/types";
import { formatDate } from "@/utils/helpers";
import { needsBuying, useAddMissing } from "../hooks/useAddMissing";
import { useAlwaysAtHome } from "../hooks/useAlwaysAtHome";
import {
  ingredientAmount,
  isFractionalCountable,
  offersSubstitute,
  recipeAmount,
} from "../utils";
import { ExclusionGate } from "./ExclusionGate";
import { IngredientProductSearch } from "./IngredientProductSearch";
import { IngredientSubstitutes, NameSubstitute } from "./IngredientSubstitutes";
import { StatusMark, useStatusLabel } from "./IngredientRow";

/**
 * The category the shelf's unit belongs to. Availability names a record's unit
 * by symbol (`available_uom`), which is not a key: the first unit answering to
 * it wins.
 */
function uomCategoryOfSymbol(
  categories: UomCategory[] | undefined,
  symbol: string | null | undefined,
): string | null {
  if (!symbol) return null;
  for (const group of categories ?? []) {
    if (group.uoms?.some((unit) => unit.symbol === symbol)) {
      return group.name;
    }
  }
  return null;
}

/**
 * The product whose form can bridge a measure that does not compare. A record
 * kept by weight or volume carries that measure in its quantity, so the product
 * form hides the per-piece weight (computeFieldDefinitions), and the reader must
 * not be sent there for it.
 */
function useMeasureFix(ingredient: IngredientAvailability) {
  const { data: uomCategories } = useUoms();
  const incomparable = ingredient.status === "incomparable";
  const category = uomCategoryOfSymbol(uomCategories, ingredient.available_uom);
  const stockedByMeasure = category === "Weight" || category === "Volume";
  return {
    incomparable,
    stockedByMeasure: incomparable && stockedByMeasure,
    itemId:
      incomparable && !stockedByMeasure
        ? ingredient.best_item?.item_id
        : undefined,
  };
}

type MeasureFix = ReturnType<typeof useMeasureFix>;

/** Where the record used first lies, and what its date says. */
function ShelfFacts({
  best,
}: {
  best: NonNullable<IngredientAvailability["best_item"]>;
}) {
  const { t } = useTranslation("recipes");
  const date = best.expiry_date && formatDate(best.expiry_date);
  const [sentence, tone] = best.expired
    ? ["availability.expired_since", "text-on-danger"]
    : best.fefo_days_left != null
      ? ["availability.fefo_expiry", "text-on-warning"]
      : ["availability.expiry_on", "text-on-muted"];
  return (
    <>
      {best.location && (
        <p className="text-xs text-on-muted">{best.location}</p>
      )}
      {date && <p className={cn("text-xs", tone)}>{t(sentence, { date })}</p>}
    </>
  );
}

/** What there is for the ingredient: which product, how much, where. */
function StockFacts({ ingredient }: { ingredient: IngredientAvailability }) {
  const { t, i18n } = useTranslation("recipes");
  const { best_item: best, stock_product_name, template_name } = ingredient;
  // Stock past its date counts for nothing, so the record's own amount is shown.
  const held = best?.expired
    ? recipeAmount(i18n, best.available_quantity, best.uom_symbol)
    : recipeAmount(
        i18n,
        ingredient.available_quantity ?? 0,
        ingredient.available_uom,
      );
  // The linked product, where neither the line nor the shelf names it already.
  const linkedProduct =
    ingredient.is_linked &&
    template_name &&
    template_name.trim() !== (stock_product_name ?? ingredient.name).trim()
      ? template_name
      : null;
  return (
    <>
      {best && held && (
        <p data-testid="in-stock">
          {t("availability.in_stock", {
            name: stock_product_name ?? ingredient.name,
            amount: held,
          })}
        </p>
      )}
      {linkedProduct && (
        <p className="text-xs text-on-muted">
          {t("availability.linked_product", { name: linkedProduct })}
        </p>
      )}
      {best && <ShelfFacts best={best} />}
      {ingredient.match_type === "fuzzy" && !ingredient.is_linked && (
        <p className="text-xs text-on-muted">{t("availability.match_fuzzy")}</p>
      )}
    </>
  );
}

/** How the amount asked for meets the stock. */
function AmountFacts({
  ingredient,
  fix,
}: {
  ingredient: IngredientAvailability;
  fix: MeasureFix;
}) {
  const { t, i18n } = useTranslation("recipes");
  const counted = recipeAmount(
    i18n,
    ingredient.required_quantity,
    ingredient.required_uom,
  );
  const fractional = isFractionalCountable(
    ingredient.required_quantity_unrounded ?? ingredient.required_quantity,
    ingredient.required_uom,
  );
  return (
    <>
      {ingredient.status === "insufficient" &&
        ingredient.short_quantity != null && (
          <p className="text-xs text-on-danger" data-testid="short-by">
            {t("availability.missing")}:{" "}
            {recipeAmount(
              i18n,
              ingredient.short_quantity,
              ingredient.required_uom,
            )}
          </p>
        )}
      {fix.incomparable && (
        <p className="text-xs text-on-warning">
          {fix.stockedByMeasure
            ? // No field on the product's form bridges a weighed record to
              // pieces; the line's own amount, in the shelf's measure, does.
              t("availability.not_comparable_measured", {
                unit: unitLabel(t, ingredient.available_uom),
              })
            : t("availability.not_comparable_hint")}
        </p>
      )}
      {ingredient.status === "unknown" && (
        <p className="text-xs text-on-warning">
          {t("availability.unknown_hint")}
        </p>
      )}
      {counted !== ingredientAmount(i18n, ingredient) && (
        <p className="text-xs text-on-muted" data-testid="counts-as">
          {t("availability.counts_as", { amount: counted })}
        </p>
      )}
      {fractional && (
        <p className="text-xs text-on-warning">
          {t("availability.fractional_hint")}
        </p>
      )}
    </>
  );
}

export interface IngredientDetailsProps {
  ingredient: IngredientAvailability;
  recipeId: string;
  activeServings: number;
  onClose: () => void;
}

type ActionsProps = Omit<IngredientDetailsProps, "onClose"> & {
  fix: MeasureFix;
};

/**
 * The press that puts a lacking line's own goods on the list; it says their
 * name, which stands apart from the substitutes offered above it.
 */
function AddToList({
  ingredient,
  recipeId,
  activeServings,
  variant,
}: Omit<ActionsProps, "fix"> & { variant: "primary" | "outline" }) {
  const { t } = useTranslation("recipes");
  const shopping = useAddMissing(recipeId, activeServings);
  const ownGoods = needsBuying(ingredient) && !ingredient.substitute;

  return (
    <Button
      type="button"
      size="content"
      variant={variant}
      // A name can be long: the button grows with it.
      className="w-full min-h-control py-2 md:min-h-10 [overflow-wrap:anywhere]"
      onClick={() => void shopping.add(ingredient.ingredient_id)}
      disabled={shopping.busy}
      isLoading={shopping.pending}
    >
      {ownGoods
        ? t("substitutes.add_to_shopping", { name: ingredient.name })
        : t("shopping.add_one")}
    </Button>
  );
}

/** What a writer can do about the ingredient, the likeliest answer first. */
function IngredientActions({
  ingredient,
  recipeId,
  activeServings,
  fix,
}: ActionsProps) {
  const { t } = useTranslation("recipes");
  const [linking, setLinking] = useState(false);
  const canWriteItems = useCanWrite("items");
  const shopping = useAddMissing(recipeId, activeServings);
  const home = useAlwaysAtHome(ingredient.name);

  const fixItemId = canWriteItems ? fix.itemId : undefined;
  // The press that uses a substitute leads where there is one to use.
  const addVariant =
    fixItemId || offersSubstitute(ingredient) ? "outline" : "primary";
  const canBuy =
    shopping.offered &&
    (needsBuying(ingredient) || (fix.incomparable && !ingredient.excluded));
  // Excluded through its product under another name: no line here to take back.
  const canToggleHome = home.isExcluded || !ingredient.excluded;
  const hasProduct = ingredient.is_linked || ingredient.match_type != null;

  return (
    <div className="flex flex-col gap-2">
      {fixItemId && (
        <Link
          to={`/inventory/items/${fixItemId}`}
          className={cn(buttonVariants({ variant: "primary" }), "w-full")}
        >
          {t("availability.not_comparable_fix")}
        </Link>
      )}
      {canBuy && (
        <AddToList
          ingredient={ingredient}
          recipeId={recipeId}
          activeServings={activeServings}
          variant={addVariant}
        />
      )}
      {needsBuying(ingredient) && (
        <NameSubstitute ingredient={ingredient} recipeId={recipeId} />
      )}
      {linking ? (
        <IngredientProductSearch
          ingredientId={ingredient.ingredient_id}
          recipeId={recipeId}
          ingredientName={ingredient.name}
          uomSymbol={ingredient.required_uom}
          onPicked={() => setLinking(false)}
        />
      ) : (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={() => setLinking(true)}
        >
          {hasProduct
            ? t("availability.choose_other_product")
            : t("availability.link_to_product")}
        </Button>
      )}
      {canToggleHome && (
        <ExclusionGate {...home.gate}>
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={home.toggle}
            disabled={home.pending}
          >
            {home.isExcluded
              ? t("meal_planner.exclusions_toggle_label_remove")
              : t("meal_planner.exclusions_toggle_label")}
          </Button>
        </ExclusionGate>
      )}
    </div>
  );
}

function Facts({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-border p-4 text-sm text-on">
      {children}
    </div>
  );
}

/**
 * Everything about one ingredient that its line does not say, under its name:
 * the contents of the sheet, and of the panel beside the line.
 */
export function IngredientDetails({
  ingredient,
  recipeId,
  activeServings,
  onClose,
  titleId,
}: IngredientDetailsProps & { titleId: string }) {
  const { i18n } = useTranslation("recipes");
  const statusLabel = useStatusLabel(ingredient);
  const fix = useMeasureFix(ingredient);
  // Linking, the shopping list and "always at home" are all `recipes:write`;
  // offered to a reader, they would end in a 403.
  const canWrite = useCanWrite("recipes");
  const amount = ingredientAmount(i18n, ingredient);
  // Of goods that were never here, the substitutes and the presses under them
  // say what there is to say. A reader has no presses, so is told in words.
  const nothingOnShelf =
    canWrite &&
    ingredient.status === "missing" &&
    !ingredient.best_item &&
    !!ingredient.substitutes?.length;

  return (
    <>
      <SheetHeader
        title={
          <span id={titleId}>
            {[ingredient.name, amount].filter(Boolean).join(" · ")}
          </span>
        }
        onClose={onClose}
      />
      <SheetBody
        className="flex flex-col gap-4 p-5"
        data-testid="ingredient-details"
      >
        {!nothingOnShelf && (
          <Facts>
            <p className="flex items-center gap-2 font-medium">
              <StatusMark ingredient={ingredient} />
              {statusLabel}
            </p>
            <StockFacts ingredient={ingredient} />
            <AmountFacts ingredient={ingredient} fix={fix} />
          </Facts>
        )}
        <IngredientSubstitutes
          ingredient={ingredient}
          recipeId={recipeId}
          activeServings={activeServings}
          onUsed={onClose}
        />
        {canWrite && (
          <IngredientActions
            ingredient={ingredient}
            recipeId={recipeId}
            activeServings={activeServings}
            fix={fix}
          />
        )}
      </SheetBody>
    </>
  );
}

/** The details as the application's usual sheet. */
export function IngredientDetailsSheet(props: IngredientDetailsProps) {
  const titleId = useId();
  return (
    <Sheet open onClose={props.onClose} aria-labelledby={titleId}>
      <IngredientDetails {...props} titleId={titleId} />
    </Sheet>
  );
}
