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
  cn,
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
 * The batch's cost per unit; null while nothing is priced. It starts from the
 * server's `unit_cost`, which divides the unrounded total: dividing the rounded
 * one here would disagree with the recipe card. The divisor is the yield a run
 * plans at, not the four-place one the recipe stores, as on the new-batch
 * sheet.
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
    // The server's rate is per the stored yield; move it to the yield a run
    // will plan.
    return (Number(breakdown.unit_cost) * full) / planned;
  }
  return Number(breakdown.total_cost) / planned;
}

/** A result as it is written, with the side of zero that colours it. */
function signedFigure(result: number | null, write: (value: number) => string) {
  return result === null ? null : { negative: result < 0, text: write(result) };
}

/**
 * What the recipe's typed price is called. The organization's reference
 * direction decides whether it is what one unit sells for (margin) or costs in
 * a shop (savings).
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
  // The reference price saves through the recipe PATCH, which asks for
  // `maker:manage`; a pencil shown under `maker:write` would be refused on
  // save. The composition offers its price editor under the same right, so the
  // way there is shown under it too.
  const canManage = useCanManage("maker");
  const currency = useOrganizationCurrency();
  const unitPrice = useUnitPrice();
  const isPhone = useRecordOnPhone();
  const { t, i18n } = useTranslation("maker");
  // Asked for this formula at a full batch and divided by the yield once. One
  // unit of the product's default formula would price another variant's
  // ingredients, and dividing it by the yield would halve a figure that is
  // already per unit.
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
  const resultTerm = resultTerms(t, direction, "planned");
  const priceWord = priceWords(t, direction);
  const updateRecipe = useUpdateMakerRecipe();

  const [refPriceDraft, setRefPriceDraft] = useState<string | null>(null);

  // An ingredient with no rate contributes zero, so an unpriced formula sums to
  // a clean 0.00. The counts tell that zero from a real one.
  const unpriced = breakdown?.missing_cost_lines.length ?? 0;
  const priced = (breakdown?.entries.length ?? 0) - unpriced;
  const labourMinutes = labourMinutesOf(recipe);
  // The breakdown is a full batch, its total already carrying the fixed lines
  // and the labour. The divisor is what a run plans at, the figure the
  // new-batch sheet plans.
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
  // A margin or saving per unit is a rate, like the cost it subtracts:
  // 0.0093 a gram is not 0.01.
  const resultFigure = signedFigure(result, (value) =>
    t("detail.card.unitCost", { amount: unitPrice(value), unit: yieldUnit }),
  );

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
    // The CostGapNote prints the gap sentence, so the figure only points a
    // screen reader at it instead of repeating it.
    <CostFigure
      value={unitCost}
      priced={priced}
      unpriced={unpriced}
      perUnit
      announce={false}
      describedBy="maker-cost-gap-note"
    />
  );
  // Names the unit the figure is per.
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
          result={resultFigure}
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
      {/* The fixed-costs total sits in its own section below, with the lines
          it sums. */}
      <StatStrip
        items={[
          {
            key: "cost",
            // Today's layer rates, not a measurement of a run, hence
            // "estimated".
            label: t("catalog.unitCostEstimated"),
            value: unitCostFigure,
            note: (
              <>
                {perUnitCaption}
                {costGaps}
              </>
            ),
          },
          {
            key: "price",
            label: priceWord.label,
            value:
              refPriceDraft === null
                ? // A sale price is a rate for one unit of output, so a product
                  // kept in grams keeps the places below a grosz: 0.001 a gram
                  // is a price, not 0.00.
                  unitPrice(recipe.reference_price)
                : "—",
            note: (
              <PriceNote
                priceWord={priceWord}
                priceHint={priceWord.hint(yieldUnit)}
                result={resultFigure}
                resultTerm={resultTerm}
                editor={priceEditor}
                onEditPrice={canManage ? editPrice : undefined}
              />
            ),
          },
        ]}
      />

      {fixedCosts}

      {pending ? (
        pending
      ) : breakdown ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <BreakdownPieChart breakdown={breakdown} />
          <Card className="p-4 space-y-2">
            <h2 className="text-xs uppercase tracking-widest text-on-muted font-medium px-1">
              {t("detail.cost.ingredients")}
            </h2>
            {breakdown.entries.length === 0 ? (
              // Not the order's message, which speaks of a Cancel button this
              // screen does not have.
              <p className="text-sm text-on-muted px-1">
                {t("detail.cost.emptyLines")}
              </p>
            ) : (
              // One grid for every row, so quantities and costs align down the
              // list.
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
                {/* Points at the CostGapNote in the summary card, so the
                    sentence is announced once and not per figure. */}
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
  result: { text: string; negative: boolean } | null;
  resultTerm: ReturnType<typeof resultTerms>;
  /** The open price editor; false while it is closed. */
  editor: ReactNode;
  /** Absent where the account may not change the price. */
  onEditPrice?: () => void;
}

/** Under the typed price, from `md` up: what it leaves over the cost, and its edit. */
function PriceNote({
  priceWord,
  priceHint,
  result,
  resultTerm,
  editor,
  onEditPrice,
}: Omit<PriceFigureProps, "price">) {
  return (
    <>
      <span id="maker-ref-price-hint">{priceHint}</span>
      {result !== null && (
        <>
          <span
            className={cn(
              "flex items-center gap-1 font-medium",
              result.negative ? "text-on-danger" : "text-on-success",
            )}
          >
            {result.negative ? (
              <TrendingDown size={12} />
            ) : (
              <TrendingUp size={12} />
            )}
            {resultTerm.label}: {result.text}
          </span>
          <span>{resultTerm.definition}</span>
        </>
      )}
      {editor ||
        (onEditPrice && (
          <Button
            size="sm"
            variant="outline"
            onClick={onEditPrice}
            data-testid="maker-ref-price-edit"
            leftIcon={<Pencil size={14} aria-hidden="true" />}
            className="mt-1 self-start"
          >
            {priceWord.edit}
          </Button>
        ))}
    </>
  );
}

/**
 * The figures on a phone: the cost and the typed price side by side, then rows
 * for what the cost leaves out, the result and the price's edit.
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
                  className={
                    result.negative ? "text-on-danger" : "text-accent-700"
                  }
                >
                  {result.text}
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
