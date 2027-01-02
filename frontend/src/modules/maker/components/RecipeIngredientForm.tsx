import { useEffect, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ChevronDown, ChevronRight, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { extractApiError, apiErrorStatus } from "@/lib/errors";
import { unitLabel } from "@/lib/i18nHelpers";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { cn } from "@/lib/utils";
import {
  FIELD_LABEL_CLASS,
  useFormGuard,
  PHONE_FORM_SECTION_TITLE,
} from "@/module-sdk";
import { UomSelect } from "@/modules/shared/components/UomSelect";
import { ProductSearchInput } from "@/modules/maker/components/ProductSearchInput";
import { useAddBomLineToRecipe } from "@/modules/maker/hooks/useRecipes";
import { useFlatUoms } from "@/modules/shared/hooks/useUoms";
import { decimalForInput, typedDecimal } from "@/utils/formatters";
import type { ProductOption } from "@/modules/maker/api/products";
import type { BomLineCreate } from "@/modules/maker/api/recipes";
import type { MissingIngredient } from "@/modules/maker/types/maker";

export interface SaveOutcome {
  onSuccess: () => void;
  onError: (err: unknown) => void;
}

/**
 * A missing ingredient the line answers: the form opens on its amount and unit,
 * and saving links it to the picked product.
 */
interface MissingLink {
  ingredient: MissingIngredient;
  saving: boolean;
  save: (
    line: BomLineCreate,
    product: ProductOption,
    outcome: SaveOutcome,
  ) => void;
  /** See `ProductSearchInput`. */
  createProduct?: ComponentProps<typeof ProductSearchInput>["createProduct"];
}

interface RecipeIngredientFormProps {
  /** The recipe a new line is added to; null for a line with a `link`. */
  recipeId: string | null;
  /**
   * The recipe's own output product, which the search never offers: the server
   * refuses it as an ingredient. Null where that product is not saved yet.
   */
  outputTemplateId: string | null;
  /**
   * Replaces the rule above the form where the surroundings already draw one.
   */
  className?: string;
  /**
   * Keep one column at every width, for a sheet: breakpoints follow the window,
   * and the sheet stays narrow in a wide one.
   */
  stacked?: boolean;
  link?: MissingLink;
  onDone?: () => void;
}

/** One row where there is room, or one column. */
function fieldLayout(stacked: boolean | undefined) {
  if (stacked) return {};
  return {
    grid: "sm:grid-cols-[minmax(0,1fr)_6rem_8rem_auto]",
    unitHint: "sm:col-span-2 sm:col-start-3 sm:row-start-2",
    submit: "sm:col-start-4 sm:row-start-1 sm:self-end",
    more: "sm:flex-row sm:items-end",
    yieldLoss: "sm:w-28 sm:shrink-0",
  };
}

/** What the form says and opens with: a new line, or a missing one's answer. */
function formStart(t: TFunction<"maker">, link: MissingLink | undefined) {
  if (!link) {
    return {
      // Two of these forms can be on one screen.
      testId: "maker-composition",
      title: t("composition.addIngredient"),
      submit: t("bom.add"),
      qty: "1",
      uomId: "",
    };
  }
  const missing = link.ingredient;
  return {
    missing,
    createProduct: link.createProduct,
    testId: "maker-link",
    title: t("composition.missing.linkTitle", { name: missing.name }),
    submit: t("composition.missing.submit"),
    qty: decimalForInput(missing.quantity, 4),
    uomId: missing.uom_id ?? "",
  };
}

/** Saving a line: it is added, or it answers a missing ingredient. */
function useSaveLine(
  recipeId: string | null,
  link: MissingLink | undefined,
): Pick<MissingLink, "saving" | "save"> {
  const add = useAddBomLineToRecipe();
  if (link) return link;
  return {
    saving: add.isPending,
    save: (data, _product, outcome) => {
      if (recipeId) add.mutate({ recipeId, data }, outcome);
    },
  };
}

/**
 * Add one ingredient to a recipe on the composition tab. Writes through the
 * per-recipe endpoint: the legacy `/maker/bom` adapter puts lines in the
 * product's *default* formula, which is wrong once a product has a second one.
 */
export function RecipeIngredientForm({
  recipeId,
  outputTemplateId,
  className,
  stacked,
  link,
  onDone,
}: RecipeIngredientFormProps) {
  const { t } = useTranslation("maker");
  const { data: uoms = [], isError: unitsFailed } = useFlatUoms();
  const { saving, save } = useSaveLine(recipeId, link);
  const start = formStart(t, link);
  const layout = fieldLayout(stacked);
  const { testId, missing, uomId: presetUomId } = start;
  // With several of these forms in a list, each control's name says which row
  // it answers.
  const named = (label: string) =>
    missing ? `${label}: ${missing.name}` : label;
  const submitLabel = saving ? t("bom.adding") : start.submit;

  const [child, setChild] = useState<ProductOption | null>(null);
  // The search text while nothing is picked.
  const [query, setQuery] = useState("");
  const [qty, setQty] = useState(start.qty);
  const [uomId, setUomId] = useState(presetUomId);
  // Most lines need neither yield loss nor notes, so they stay folded away.
  const [showMore, setShowMore] = useState(false);
  const [yieldLoss, setYieldLoss] = useState("0");
  const [notes, setNotes] = useState("");
  // The class the line stands for ("Meat class I"): any product of it may
  // fill the line at the run.
  const [group, setGroup] = useState("");
  // Shown next to the line, not in a toast: the refusals are about the picked
  // product, and the sentence has to stay while another one is picked.
  const [error, setError] = useState<string | null>(null);
  // A click on another tab would throw away a picked product or a typed class
  // or note.
  useFormGuard(
    child !== null || group.trim() !== "" || notes.trim() !== "",
    t("composition.ingredientGuard"),
  );

  // Everything as the form opens, so rebuilding it would lose nothing.
  const untouched = [
    child === null,
    query.trim() === "",
    qty === start.qty,
    uomId === presetUomId,
    yieldLoss === "0",
    notes.trim() === "",
    group.trim() === "",
  ].every(Boolean);

  // The person names the unit: preset to the stock unit, a "400" meant as grams
  // is saved as 400 packs or kilograms. A missing ingredient already names its
  // own.
  useEffect(() => {
    setUomId(presetUomId);
  }, [child, presetUomId]);

  const selectedUom = uoms.find((u) => u.id === uomId);
  // The maker converts the quantity into the ingredient's stock unit and
  // refuses a unit it cannot convert, so the picker offers only convertible
  // ones.
  const stockUomId = child?.uom_id ?? null;
  const stockSymbol = stockUomId
    ? (uoms.find((u) => u.id === stockUomId)?.symbol ?? "")
    : "";
  const parsedQty = Number(typedDecimal(qty));
  const canSubmit =
    child !== null &&
    !Number.isNaN(parsedQty) &&
    parsedQty > 0 &&
    !!selectedUom &&
    !saving;

  function handleAdd() {
    if (!child || !selectedUom) return;
    setError(null);
    const data = {
      child_template_id: child.product_template_id,
      qty_per_batch: String(parsedQty),
      unit: selectedUom.symbol,
      uom_id: selectedUom.id,
      yield_loss_pct: typedDecimal(yieldLoss) || "0",
      notes: notes.trim() || null,
      group_name: group.trim() || null,
    };
    const outcome = {
      onSuccess: () => {
        setChild(null);
        setQty("1");
        setYieldLoss("0");
        setNotes("");
        setGroup("");
        setShowMore(false);
        setError(null);
        toast.success(t("composition.ingredientAdded"));
        onDone?.();
      },
      onError: (err: unknown) => {
        const duplicate = apiErrorStatus(err) === 409;
        setError(
          duplicate
            ? t("composition.errors.duplicateIngredient")
            : extractApiError(err, t("composition.errors.addIngredient")),
        );
      },
    };
    save(data, child, outcome);
  }

  return (
    <div
      className={cn("border-t border-border pt-3 space-y-3", className)}
      data-holds-input={!untouched || undefined}
    >
      <h3
        className={cn(
          "text-xs uppercase tracking-widest text-on-muted font-medium",
          PHONE_FORM_SECTION_TITLE,
        )}
      >
        {start.title}
      </h3>
      <div className={cn("grid grid-cols-1 gap-x-2 gap-y-1.5", layout.grid)}>
        <div className="min-w-0">
          {child ? (
            <div className="min-w-0 space-y-1.5">
              <span className={FIELD_LABEL_CLASS}>{t("bom.childLabel")}</span>
              <div
                className="flex h-control min-w-0 items-center gap-2 rounded-lg border border-border bg-surface-card px-3 text-sm md:h-10"
                data-testid={`${testId}-child-selected`}
              >
                <span className="flex-1 min-w-0 truncate font-medium text-on">
                  {child.name}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="inline"
                  onClick={() => {
                    setChild(null);
                    setError(null);
                  }}
                  className="p-0 text-on-muted hover:text-on"
                  aria-label={named(t("bom.childClear"))}
                  data-testid={`${testId}-child-clear`}
                >
                  <X size={14} />
                </Button>
              </div>
            </div>
          ) : (
            <ProductSearchInput
              label={t("bom.childLabel")}
              placeholder={t("bom.childPlaceholder")}
              testId={`${testId}-child-search`}
              excludeTemplateId={outputTemplateId}
              createProduct={start.createProduct}
              onQueryChange={setQuery}
              onSelect={(picked) => {
                setQuery("");
                setChild(picked);
                setError(null);
              }}
            />
          )}
        </div>
        <Input
          inputMode="decimal"
          label={t("bom.qtyLabel")}
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          wrapperClassName="min-w-0"
          data-testid={`${testId}-qty-input`}
        />
        <div className="min-w-0 space-y-1.5">
          {/* No htmlFor: the picker is a button, not a field. */}
          <p className={FIELD_LABEL_CLASS}>{t("bom.unitLabel")}</p>
          <UomSelect
            compact
            inline
            value={uomId || null}
            onChange={(id) => setUomId(id)}
            convertibleTo={
              stockUomId
                ? [stockUomId, ...(child?.measure_uom_ids ?? [])]
                : null
            }
          />
        </div>
        {/* After the unit picker in the DOM, so on a phone's single column it
            reads under the picker it explains. From sm up it sits under the
            unit column. */}
        {stockUomId && !unitsFailed && (
          <p
            className={cn("text-xs text-on-muted", layout.unitHint)}
            data-testid="uom-convertible-hint"
          >
            {t("bom.unitMustBeConvertible", {
              unit: unitLabel(t, stockSymbol),
            })}
          </p>
        )}
        <Button
          onClick={handleAdd}
          disabled={!canSubmit}
          leftIcon={<Plus size={16} />}
          className={cn("shrink-0 whitespace-nowrap", layout.submit)}
          aria-label={named(submitLabel)}
          data-testid={`${testId}-add-line`}
        >
          {submitLabel}
        </Button>
      </div>

      {error && (
        <p
          role="alert"
          className="text-xs font-medium text-red-600"
          data-testid={`${testId}-error`}
        >
          {error}
        </p>
      )}

      <div>
        {" "}
        <Button
          size="content"
          type="button"
          variant="ghost"
          onClick={() => setShowMore((v) => !v)}
          className="px-1 min-h-touch md:min-h-0 min-w-touch md:min-w-0 gap-1 text-xs uppercase tracking-widest text-on-muted font-medium hover:text-on hover:bg-transparent active:bg-transparent"
          aria-expanded={showMore}
          aria-label={named(t("composition.moreFields"))}
          data-testid={`${testId}-more-toggle`}
        >
          {showMore ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          {t("composition.moreFields")}
        </Button>
        {showMore && (
          <div className="mt-2 space-y-2">
            <div className={cn("flex flex-col gap-2", layout.more)}>
              <Input
                inputMode="decimal"
                label={t("bom.yieldLabel")}
                value={yieldLoss}
                onChange={(e) => setYieldLoss(e.target.value)}
                wrapperClassName={layout.yieldLoss}
                aria-describedby={`${testId}-yield-hint`}
                data-testid={`${testId}-yield-input`}
              />
              <Input
                label={t("bom.notesLabel")}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t("bom.notesPlaceholder")}
                wrapperClassName="flex-1 min-w-0"
                data-testid={`${testId}-notes-input`}
              />
            </div>
            <Input
              label={t("composition.classLabel")}
              value={group}
              maxLength={60}
              onChange={(e) => setGroup(e.target.value)}
              placeholder={t("composition.classPlaceholder")}
              aria-describedby={`${testId}-class-hint`}
              data-testid={`${testId}-class-input`}
            />
            <p id={`${testId}-class-hint`} className="text-xs text-on-muted">
              {t("composition.classHint")}
            </p>
            {/* Zero is a normal answer. The loss is measured by entering what
                came out when the order is closed; this number only reserves
                material so the plan adds up. */}
            <p
              id={`${testId}-yield-hint`}
              className="text-xs text-on-muted"
              data-testid={`${testId}-yield-hint`}
            >
              {t("bom.yieldHint")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
