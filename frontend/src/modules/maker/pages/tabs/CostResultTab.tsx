import { useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Check, Pencil, TrendingDown, TrendingUp, X } from "lucide-react";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { QueryError } from "@/components/ui/QueryResult";
import {
  FieldRow,
  LineRow,
  RecordFrame,
  StatStrip,
  useRecordOnPhone,
} from "@/module-sdk";
import { Input } from "@/components/ui/Input";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { unitResult, useUnitPrice } from "@/hooks/useMoney";
import { formatMoney } from "@/utils/formatters";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { useBomCostEstimate } from "@/modules/maker/hooks/useBom";
import {
  useMakerSettings,
  useUpdateMakerRecipe,
} from "@/modules/maker/hooks/useRecipes";
import { resultTerms } from "@/modules/maker/hooks/useResultTerms";
import { useCanManage } from "@/hooks/useCanWrite";
import { BreakdownPieChart } from "@/modules/maker/components/BreakdownPieChart";
import { CostLinesEditor } from "@/modules/maker/components/CostLinesEditor";
import { CostFigure, CostGapNote } from "@/modules/maker/components/CostFigure";
import { plannedYieldQty } from "@/modules/maker/lib/plannedYield";
import { readableQty } from "@/modules/maker/lib/readableQty";
import type {
  CostBreakdownResponse,
  MakerRecipe,
} from "@/modules/maker/types/maker";

interface CostResultTabProps {
  /** Opens where an ingredient's price is set: the composition tab. */
  onAddPrices?: () => void;
  recipe: MakerRecipe;
}

/** Minutes the timed steps take, shown beside the labour line. */
function labourMinutesOf(recipe: MakerRecipe) {
  return (
    recipe.process_steps?.reduce(
      (sum, step) => sum + Number(step.minutes ?? 0),
      0,
    ) ?? 0
  );
}

/**
 * The batch's cost per unit. The server divides the unrounded total; dividing
 * its grosze-rounded total here again is how this tab and the recipe card came
 * to disagree. The divisor is the yield a run plans at, not the four-place
 * figure the recipe stores: a new-batch sheet plans the same quantity, and the
 * two screens quote one cost.
 *
 * Null while nothing is priced.
 */
function unitCostOf(
  breakdown: CostBreakdownResponse | undefined,
  priced: number,
  batchYieldQty: string,
  plannedYield: string,
): number | null {
  if (!breakdown || priced <= 0) return null;
  const planned = Number(plannedYield);
  if (!Number.isFinite(planned) || planned <= 0) return null;
  const full = Number(batchYieldQty);
  if (breakdown.unit_cost != null && Number.isFinite(full) && full > 0) {
    // The server's rate is per the full batch's yield; move it to the yield
    // the run will plan.
    return (Number(breakdown.unit_cost) * full) / planned;
  }
  return Number(breakdown.total_cost) / planned;
}

/**
 * What the recipe's typed price is called. The organization's reference
 * direction decides what it is — what one unit sells for (margin) or what it
 * costs in a shop (savings) — and the card asks for that by name.
 */
function priceWords(t: TFunction<"maker">, direction: string | undefined) {
  return direction === "SAVINGS"
    ? {
        label: t("detail.cost.shopPrice"),
        edit: t("detail.cost.editShopPrice"),
        saved: t("detail.cost.shopPriceSaved"),
        failed: t("detail.cost.shopPriceSaveFailed"),
        hint: (unit: string) => t("detail.cost.shopPriceHint", { unit }),
      }
    : {
        label: t("detail.cost.referencePrice"),
        edit: t("detail.cost.editReferencePrice"),
        saved: t("detail.cost.referencePriceSaved"),
        failed: t("detail.cost.referencePriceSaveFailed"),
        hint: (unit: string) => t("detail.cost.salePriceHint", { unit }),
      };
}

export function CostResultTab({ recipe, onAddPrices }: CostResultTabProps) {
  // The reference price saves through the recipe PATCH, which asks
  // `maker:manage` like the rest of the formula; offering the pencil under
  // `maker:write` let a member do the work and meet the refusal on save.
  // The composition offers its price editor under the same right, so the
  // way there is only shown to an account that will find it.
  const canManage = useCanManage("maker");
  const currency = useOrganizationCurrency();
  const unitPrice = useUnitPrice();
  const isPhone = useRecordOnPhone();
  const { t, i18n } = useTranslation("maker");
  // The estimate is asked for THIS formula at a full batch, so the tab
  // divides by the yield exactly once. Fetching one unit of the product's
  // default formula and dividing that by the yield would price someone else's
  // ingredients for a variant, and halve a number that is already per unit.
  const {
    data: breakdown,
    isLoading,
    isError,
    error,
    refetch,
  } = useBomCostEstimate(recipe.output_template_id, {
    recipeId: recipe.id,
    qty: recipe.batch_yield_qty,
  });
  const direction = useMakerSettings().data?.reference_direction;
  const resultTerm = resultTerms(t, direction);
  const priceWord = priceWords(t, direction);
  const updateRecipe = useUpdateMakerRecipe();

  const [refPriceDraft, setRefPriceDraft] = useState<string | null>(null);

  // An ingredient with no rate contributes zero, so a formula nobody has
  // priced sums to a clean 0.00 — and this tab printed that as the cost
  // while the row it came from said "—". The counts say which zero it is.
  const unpriced = breakdown?.missing_cost_lines.length ?? 0;
  const priced = (breakdown?.entries.length ?? 0) - unpriced;
  const labourMinutes = labourMinutesOf(recipe);
  // breakdown is a full batch of this formula, its total already carrying
  // the fixed lines and the labour: one division, batch → unit. The server
  // divides the unrounded total; dividing its grosze-rounded total here
  // again is how this tab and the recipe card came to disagree. The divisor
  // is what a run plans at, the same figure the new-batch sheet plans.
  const plannedYield = plannedYieldQty(recipe.batch_yield_qty);
  const yieldUnit =
    unitLabel(t, recipe.batch_yield_uom_symbol) ||
    t("create.needs.unitFallback");
  const unitCost = unitCostOf(
    breakdown,
    priced,
    recipe.batch_yield_qty,
    plannedYield,
  );
  const referencePrice = recipe.reference_price
    ? Number(recipe.reference_price)
    : null;

  const result =
    unitCost !== null && referencePrice !== null
      ? unitResult(referencePrice, unitCost, currency, i18n.language)
      : null;

  async function saveRefPrice() {
    if (refPriceDraft === null) return;
    const value = refPriceDraft.trim();
    if (value === "" || Number.isNaN(Number(value))) {
      setRefPriceDraft(null);
      return;
    }
    try {
      await updateRecipe.mutateAsync({
        recipeId: recipe.id,
        data: { reference_price: value },
      });
      setRefPriceDraft(null);
      toast.success(priceWord.saved);
    } catch (err) {
      toast.error(extractApiError(err, priceWord.failed));
    }
  }

  const unitCostFigure = (
    // The CostGapNote prints the gap sentence visibly, so the figure does not
    // repeat it to a screen reader and only points at that note.
    <CostFigure
      value={unitCost}
      priced={priced}
      unpriced={unpriced}
      perUnit
      announce={false}
      describedBy="maker-cost-gap-note"
    />
  );
  // The figure is total ÷ the yield a run plans, so it is per unit. The
  // caption names that unit and the {{qty}} it is per.
  const perUnitCaption = t("detail.cost.perYieldUnit", {
    unit: yieldUnit,
    qty: formatQuantityLocalized(
      t,
      plannedYield,
      recipe.batch_yield_uom_symbol,
    ),
  });
  const costGaps = (
    <CostGaps
      breakdown={breakdown}
      priced={priced}
      unpriced={unpriced}
      onAddPrices={canManage ? onAddPrices : undefined}
    />
  );
  const priceEditor = refPriceDraft !== null && (
    <RefPriceEditor
      draft={refPriceDraft}
      label={priceWord.label}
      pending={updateRecipe.isPending}
      onChange={setRefPriceDraft}
      onSave={saveRefPrice}
    />
  );
  const editPrice = () => setRefPriceDraft(recipe.reference_price ?? "");
  const fixedCosts = (
    <CostLinesEditor
      recipeId={recipe.id}
      lines={recipe.cost_lines ?? []}
      labourCost={recipe.labour_cost}
      labourMinutes={labourMinutes}
    />
  );
  const pending = isLoading ? (
    <div className="text-center py-8 text-on-muted text-sm">
      {t("detail.loading")}
    </div>
  ) : isError ? (
    <Card className="p-4">
      <QueryError error={error} onRetry={() => void refetch()} />
    </Card>
  ) : null;

  if (isPhone) {
    return (
      <div className="space-y-4">
        <PhoneCostSummary
          costFigure={unitCostFigure}
          costCaption={perUnitCaption}
          gaps={unpriced > 0 ? costGaps : null}
          price={unitPrice(recipe.reference_price)}
          priceWord={priceWord}
          priceHint={priceWord.hint(yieldUnit)}
          result={result}
          resultTerm={resultTerm}
          editor={priceEditor}
          onEditPrice={canManage ? editPrice : undefined}
        />
        {fixedCosts}
        {pending}
        {breakdown && !pending && (
          <>
            <IngredientCostRows
              breakdown={breakdown}
              priced={priced}
              unpriced={unpriced}
            />
            <BreakdownPieChart breakdown={breakdown} />
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Summary cards. The fixed-costs total is not one of them: it sits in
          the fixed-cost lines section below, because the figure belongs with
          the lines it sums. */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Card className="p-4">
          <p className="flex min-h-control items-center text-xs text-on-muted uppercase tracking-widest font-medium md:min-h-10">
            {/* Layer rates today, not a measurement of a run — the card
                above this tab names the same figure "estimated". */}
            {t("catalog.unitCostEstimated")}
          </p>
          <p className="text-xl font-semibold text-on mt-1">{unitCostFigure}</p>
          <p className="text-xs text-on-muted mt-0.5">{perUnitCaption}</p>
          {costGaps}
        </Card>

        <PriceCard
          priceWord={priceWord}
          price={
            refPriceDraft === null
              ? // A sale price is a rate for what one unit of output sells
                // for, so a product kept in grams keeps the places below a
                // grosz: 0.001 a gram is a price, not 0.00.
                unitPrice(recipe.reference_price)
              : "—"
          }
          priceHint={priceWord.hint(yieldUnit)}
          result={result}
          resultTerm={resultTerm}
          editor={priceEditor}
          onEditPrice={canManage ? editPrice : undefined}
        />
      </div>

      {fixedCosts}

      {/* Ingredient cost breakdown */}
      {pending ? (
        pending
      ) : breakdown ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <BreakdownPieChart breakdown={breakdown} />
          <Card className="p-4 space-y-2">
            <h3 className="text-xs uppercase tracking-widest text-on-muted font-medium px-1">
              {t("detail.cost.ingredients")}
            </h3>
            {breakdown.entries.length === 0 ? (
              // Not the order's message: this screen has no Cancel
              // button and cannot have one.
              <p className="text-sm text-on-muted px-1">
                {t("detail.cost.emptyLines")}
              </p>
            ) : (
              // One grid for every row, so the quantities end on one line
              // down the list and so do the costs.
              <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3 gap-y-2">
                {breakdown.entries.map((entry, index) => (
                  <div
                    key={`${entry.child_template_id}:${index}`}
                    className="col-span-3 grid grid-cols-subgrid items-center text-sm px-1 py-1"
                  >
                    <span className="min-w-0 text-on">
                      <span className="block break-words">
                        {entry.child_template_name ??
                          entry.child_template_id.slice(0, 8)}
                      </span>
                      {entry.cost_source === "last_purchase" && (
                        <span className="block text-xs text-on-muted">
                          {t("costSource.last_purchase")}
                        </span>
                      )}
                    </span>
                    <span className="text-right tabular-nums text-on-muted">
                      {amountOf(t, entry.consumed_qty, entry.unit)}
                    </span>
                    <span className="text-right tabular-nums font-medium text-on">
                      {formatMoney(entry.cost, currency, i18n.language)}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div className="border-t border-border pt-2 flex items-center justify-between text-sm px-1">
              <span className="font-semibold text-on">
                {t("detail.cost.total")}
              </span>
              <span className="font-semibold text-on">
                {/* Same visible CostGapNote up in the summary card — the
                    sentence is announced there once, not once per figure.
                    Both figures point at the same note. */}
                <CostFigure
                  value={breakdown.ingredients_cost}
                  priced={priced}
                  unpriced={unpriced}
                  announce={false}
                  describedBy="maker-cost-gap-note"
                />
              </span>
            </div>
          </Card>
        </div>
      ) : null}
    </div>
  );
}

interface PriceFigureProps {
  priceWord: ReturnType<typeof priceWords>;
  price: string;
  priceHint: string;
  result: number | null;
  resultTerm: ReturnType<typeof resultTerms>;
  /** The open price editor; false while it is closed. */
  editor: ReactNode;
  /** Absent where the account may not change the price. */
  onEditPrice?: () => void;
}

/** The typed price and what it leaves over the cost, from `md` up. */
function PriceCard({
  priceWord,
  price,
  priceHint,
  result,
  resultTerm,
  editor,
  onEditPrice,
}: PriceFigureProps) {
  const unitPrice = useUnitPrice();
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex min-h-control items-center text-xs text-on-muted uppercase tracking-widest font-medium md:min-h-10">
          {priceWord.label}
        </p>
        {editor ||
          (onEditPrice && (
            <Button
              size="icon"
              variant="ghost"
              onClick={onEditPrice}
              aria-label={priceWord.edit}
              data-testid="maker-ref-price-edit"
            >
              <Pencil size={14} />
            </Button>
          ))}
      </div>
      <p className="text-xl font-semibold text-on mt-1">{price}</p>
      <p id="maker-ref-price-hint" className="text-xs text-on-muted mt-0.5">
        {priceHint}
      </p>
      {result !== null && (
        <p
          className={`text-xs font-medium mt-0.5 flex items-center gap-1 ${
            result >= 0 ? "text-accent-600" : "text-red-500"
          }`}
        >
          {result >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
          {/* The result is a margin or saving per unit, a rate like the
                  cost it subtracts: 0.0093 a gram is not 0.01. */}
          {resultTerm.label}: {unitPrice(result)}
        </p>
      )}
      {result !== null && (
        <p className="text-xs text-on-muted mt-0.5">{resultTerm.definition}</p>
      )}
    </Card>
  );
}

/**
 * The figures on a phone: the cost and the typed price side by side, and in
 * rows under them what the cost leaves out, the result and the price's edit.
 */
function PhoneCostSummary({
  costFigure,
  costCaption,
  gaps,
  price,
  priceWord,
  priceHint,
  result,
  resultTerm,
  editor,
  onEditPrice,
}: PriceFigureProps & {
  costFigure: ReactNode;
  costCaption: string;
  gaps: ReactNode;
}) {
  const { t } = useTranslation("maker");
  const unitPrice = useUnitPrice();
  return (
    <>
      <StatStrip
        items={[
          {
            key: "cost",
            label: t("catalog.unitCostEstimated"),
            value: costFigure,
            note: costCaption,
          },
          {
            key: "price",
            label: priceWord.label,
            value: price,
            note: <span id="maker-ref-price-hint">{priceHint}</span>,
          },
        ]}
      />
      {(gaps || result !== null || onEditPrice) && (
        <RecordFrame>
          {gaps && <div className="py-3">{gaps}</div>}
          {result !== null && (
            <dl>
              <FieldRow label={resultTerm.label} note={resultTerm.definition}>
                <span
                  className={result >= 0 ? "text-accent-600" : "text-on-danger"}
                >
                  {unitPrice(result)}
                </span>
              </FieldRow>
            </dl>
          )}
          {onEditPrice &&
            (editor ? (
              <div className="py-3">{editor}</div>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="content"
                onClick={onEditPrice}
                data-testid="maker-ref-price-edit"
                leftIcon={<Pencil size={16} aria-hidden="true" />}
                className="flex min-h-control-lg w-full justify-start gap-2 rounded-none px-0 text-left text-sm text-on-primary hover:bg-transparent"
              >
                {priceWord.edit}
              </Button>
            ))}
        </RecordFrame>
      )}
    </>
  );
}

/** The field the typed price is changed in, with its save and cancel. */
function RefPriceEditor({
  draft,
  label,
  pending,
  onChange,
  onSave,
}: {
  draft: string;
  label: string;
  pending: boolean;
  onChange: (draft: string | null) => void;
  onSave: () => void;
}) {
  const { t } = useTranslation("maker");
  return (
    <div className="flex items-center gap-1">
      <Input
        wrapperClassName="w-24"
        type="number"
        step="any"
        min="0"
        value={draft}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        aria-describedby="maker-ref-price-hint"
        data-testid="maker-ref-price-input"
      />
      <Button
        size="icon"
        variant="ghost"
        onClick={onSave}
        disabled={pending}
        aria-label={t("common:actions.save")}
      >
        <Check size={16} className="text-accent-600" />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        onClick={() => onChange(null)}
        aria-label={t("common:actions.cancel")}
      >
        <X size={16} />
      </Button>
    </div>
  );
}

/** The ingredients' costs on a phone: a row each, their total the last. */
function IngredientCostRows({
  breakdown,
  priced,
  unpriced,
}: {
  breakdown: CostBreakdownResponse;
  priced: number;
  unpriced: number;
}) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  return (
    <RecordFrame title={t("detail.cost.ingredients")}>
      {breakdown.entries.length === 0 ? (
        <p className="py-3 text-sm text-on-muted">
          {t("detail.cost.emptyLines")}
        </p>
      ) : (
        breakdown.entries.map((entry, index) => (
          <LineRow
            key={`${entry.child_template_id}:${index}`}
            name={
              entry.child_template_name ?? entry.child_template_id.slice(0, 8)
            }
            detail={
              entry.cost_source === "last_purchase" &&
              t("costSource.last_purchase")
            }
            amount={amountOf(t, entry.consumed_qty, entry.unit)}
            amountDetail={formatMoney(entry.cost, currency, i18n.language)}
          />
        ))
      )}
      <dl>
        <FieldRow label={t("detail.cost.total")}>
          <span className="font-semibold">
            <CostFigure
              value={breakdown.ingredients_cost}
              priced={priced}
              unpriced={unpriced}
              announce={false}
              describedBy="maker-cost-gap-note"
            />
          </span>
        </FieldRow>
      </dl>
    </RecordFrame>
  );
}

/** What the unit cost leaves out, said once under it. */
function CostGaps({
  breakdown,
  priced,
  unpriced,
  onAddPrices,
}: {
  breakdown: CostBreakdownResponse | undefined;
  priced: number;
  unpriced: number;
  onAddPrices?: () => void;
}) {
  return (
    <>
      <CostGapNote
        priced={priced}
        unpriced={unpriced}
        id="maker-cost-gap-note"
        perUnit
      />
      {breakdown && unpriced > 0 && (
        <MissingPrices
          names={breakdown.entries
            .filter((entry) =>
              breakdown.missing_cost_lines.includes(entry.child_template_id),
            )
            .map((entry) => entry.child_template_name ?? "")
            .filter(Boolean)}
          onAddPrices={onAddPrices}
        />
      )}
    </>
  );
}

/** The ingredients the cost leaves out, by name, and where to price them. */
function MissingPrices({
  names,
  onAddPrices,
}: {
  names: string[];
  onAddPrices?: () => void;
}) {
  const { t } = useTranslation("maker");
  return (
    <div className="mt-1 space-y-1" data-testid="maker-cost-missing-prices">
      {names.length > 0 && (
        <p className="text-xs text-on-secondary">
          {t("cost.missingPrices", { names: names.join(", ") })}
        </p>
      )}
      {onAddPrices && (
        <Button
          variant="link"
          size="sm"
          className="px-0"
          onClick={onAddPrices}
          data-testid="maker-cost-add-prices"
        >
          {t("cost.addPrices")}
        </Button>
      )}
    </div>
  );
}

/** A line's amount as a cook writes it: 18 g, not 0.018 kg. */
function amountOf(
  t: TFunction,
  qty: string | number | null | undefined,
  unit: string | null | undefined,
): string {
  const shown = readableQty(qty, unit);
  return formatQuantityLocalized(t, shown.qty, shown.symbol);
}
