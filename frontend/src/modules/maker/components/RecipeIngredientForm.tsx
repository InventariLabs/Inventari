import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import axios from "axios";
import { ChevronDown, ChevronRight, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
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
import {
  useAddBomLineToRecipe,
  useLinkMissingIngredient,
} from "@/modules/maker/hooks/useRecipes";
import { useFlatUoms } from "@/modules/shared/hooks/useUoms";
import { decimalForInput, typedDecimal } from "@/utils/formatters";
import type { ProductOption } from "@/modules/maker/api/products";
import type { MissingIngredient } from "@/modules/maker/types/maker";

interface RecipeIngredientFormProps {
  recipeId: string;
  /**
   * The recipe's own output product. The search never offers it: the
   * server refuses a line that names the output as an ingredient, and the
   * id is known here before a single character is typed.
   */
  outputTemplateId: string;
  /** Replaces the rule above the form where its surroundings already draw one. */
  className?: string;
  /**
   * Keep one column at every width, for a sheet: breakpoints follow the
   * window, and the sheet stays narrow in a wide one.
   */
  stacked?: boolean;
  /**
   * The missing ingredient this line answers: the form opens on its amount
   * and unit, and saving links it to the picked product.
   */
  missing?: MissingIngredient;
  onDone?: () => void;
}

/** Where the fields stand: one row where there is room, or one column. */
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
function formStart(
  t: TFunction<"maker">,
  missing: MissingIngredient | undefined,
) {
  if (!missing) {
    return {
      // Two of these forms can be on one screen.
      testId: "maker-composition",
      title: t("composition.addIngredient"),
      submit: t("bom.add"),
      qty: "1",
      uomId: "",
    };
  }
  return {
    testId: "maker-link",
    title: t("composition.missing.linkTitle", { name: missing.name }),
    submit: t("composition.missing.submit"),
    qty: decimalForInput(missing.quantity, 4),
    uomId: missing.uom_id ?? "",
  };
}

/** Saving a line: it is added, or it answers a missing ingredient. */
function useSaveLine(recipeId: string, missing: MissingIngredient | undefined) {
  const add = useAddBomLineToRecipe();
  const link = useLinkMissingIngredient();
  return {
    saving: add.isPending || link.isPending,
    save(
      data: Parameters<typeof add.mutate>[0]["data"],
      outcome: { onSuccess: () => void; onError: (err: unknown) => void },
    ) {
      if (missing) {
        link.mutate({ recipeId, missingId: missing.id, data }, outcome);
      } else {
        add.mutate({ recipeId, data }, outcome);
      }
    },
  };
}

/**
 * Add one ingredient to a recipe, in place on the composition tab.
 *
 * Writes through the per-recipe endpoint rather than the legacy
 * `/maker/bom` adapter, which always lands lines in the product's *default*
 * formula — wrong as soon as a product has a second one.
 */
export function RecipeIngredientForm({
  recipeId,
  outputTemplateId,
  className,
  stacked,
  missing,
  onDone,
}: RecipeIngredientFormProps) {
  const { t } = useTranslation("maker");
  const { data: uoms = [], isError: unitsFailed } = useFlatUoms();
  const { saving, save } = useSaveLine(recipeId, missing);
  const start = formStart(t, missing);
  const layout = fieldLayout(stacked);
  const { testId, uomId: presetUomId } = start;
  // A form answering one row of a list says which row in each control's name.
  const named = (label: string) =>
    missing ? `${label}: ${missing.name}` : label;
  const submitLabel = saving ? t("bom.adding") : start.submit;

  const [child, setChild] = useState<ProductOption | null>(null);
  // What stands in the search box while nothing is picked.
  const [query, setQuery] = useState("");
  const [qty, setQty] = useState(start.qty);
  const [uomId, setUomId] = useState(presetUomId);
  // Yield loss and notes were only reachable from the legacy /maker/bom form,
  // so the main path could not set them at all. They stay folded away — most
  // lines need neither.
  const [showMore, setShowMore] = useState(false);
  const [yieldLoss, setYieldLoss] = useState("0");
  const [notes, setNotes] = useState("");
  // The class the line stands for ("Meat class I"): any product of it may
  // fill the line at the run.
  const [group, setGroup] = useState("");
  // A refusal about this line belongs next to the line, not in a toast that
  // is gone four seconds later: the rules this endpoint enforces are about
  // the product that was picked, and the reader needs the sentence still on
  // screen while picking a different one.
  const [error, setError] = useState<string | null>(null);
  // A picked product or a typed class or note is work a click on another
  // tab would throw away.
  useFormGuard(
    child !== null || group.trim() !== "" || notes.trim() !== "",
    t("composition.ingredientGuard"),
  );

  // Everything as the form opens, so a rebuilt one would lose nothing.
  const untouched = [
    child === null,
    query.trim() === "",
    qty === start.qty,
    uomId === presetUomId,
    yieldLoss === "0",
    notes.trim() === "",
    group.trim() === "",
  ].every(Boolean);

  // The unit is the person's to name, for every product: preset to the stock
  // unit, a "400" meant as grams is saved as 400 packs or kilograms. A missing
  // ingredient already names its own.
  useEffect(() => {
    setUomId(presetUomId);
  }, [child, presetUomId]);

  const selectedUom = uoms.find((u) => u.id === uomId);
  // The maker converts this quantity into the ingredient's stock unit, and
  // refuses a line in a unit it cannot convert. The picked product's unit is
  // the stock unit the catalogue declares, so the picker offers only what the
  // guard will accept instead of letting the refusal be the first word.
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
        const duplicate =
          axios.isAxiosError(err) && err.response?.status === 409;
        setError(
          duplicate
            ? t("composition.errors.duplicateIngredient")
            : extractApiError(err, t("composition.errors.addIngredient")),
        );
      },
    };
    save(data, outcome);
  }

  return (
    <div
      className={cn("border-t border-border pt-3 space-y-3", className)}
      data-holds-input={!untouched || undefined}
    >
      <h4
        className={cn(
          "text-xs uppercase tracking-widest text-on-muted font-medium",
          PHONE_FORM_SECTION_TITLE,
        )}
      >
        {start.title}
      </h4>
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
          {/* No htmlFor: the picker is a button, not a field —
              same as every other labelled UomSelect in the app. */}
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
        {/* After the unit picker in the DOM, so on a phone, where the row is
            one column, it reads under the picker it explains. From sm up it
            sits under the unit column instead of the ingredient column. */}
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
            {/* The question this field does not answer is the one people bring
                to it: "how much did I actually lose?". That is measured after
                the fact, by entering what came out when the order is closed,
                and it is the main path — this number only reserves material so
                the plan adds up. Saying so is the whole fix; zero is a normal
                answer and nothing said it before. */}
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
