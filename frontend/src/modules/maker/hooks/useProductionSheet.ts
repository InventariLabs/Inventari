import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useCanWrite } from "@/hooks/useCanWrite";
import { extractApiError, extractApiErrorCode } from "@/lib/errors";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { useDebounce } from "@/module-sdk";
import { plannedYieldQty } from "@/modules/maker/lib/plannedYield";
import { todayIso } from "@/utils/formatters";
import {
  useCreateProductionOrder,
  useProductionPreview,
  useRecordMadeProduction,
} from "@/modules/maker/hooks/useProduction";
import { parseShortageError } from "@/modules/maker/lib/shortageError";
import { keepsUntil } from "@/module-sdk";
import { useBatchChoice } from "@/modules/maker/hooks/useBatchChoice";
import { withUsedAmounts } from "@/modules/maker/lib/batchChoice";
import { useUsedIngredients } from "@/modules/maker/hooks/useUsedIngredients";
import { rowsFromPlans } from "@/modules/maker/lib/usedIngredients";
import { useIngredientRun } from "@/modules/maker/hooks/useIngredientRun";
import { useRunEstimate } from "@/modules/maker/hooks/useEstimate";
import { baseLines, type Reference } from "@/modules/maker/lib/scaleRun";
import {
  getUomCategoryName,
  useFlatUoms,
  useUoms,
} from "@/modules/shared/hooks/useUoms";
import type { IngredientBatchQuery } from "@/modules/maker/api/batches";
import type { ProductOption } from "@/modules/maker/api/products";
import type {
  IngredientRunInput,
  ProductionMode,
  ProductionPreviewInput,
  ProductionPreviewResponse,
  ProductionOrderCreateInput,
  ShortageEntry,
  UsedIngredient,
} from "@/modules/maker/types/maker";

/** What sizes a run: how much it should make, or what goes into it. */
export type RunSource = "output" | "ingredients";

export interface PreselectedProduct {
  output_template_id: string;
  name: string;
  recipe_id?: string | null;
  /** A quantity to start the form with, e.g. what a reorder alert asks to make. */
  quantity?: string;
  /** Opens the form as a plan rather than as a run already made. */
  mode?: ProductionMode;
  /**
   * What an earlier batch put in: the form opens sized by what goes in, each
   * line starting at that batch's quantity and following the meat typed.
   */
  like?: Reference;
}

function preselectedOption(product: PreselectedProduct): ProductOption {
  return {
    product_template_id: product.output_template_id,
    name: product.name,
    sku: null,
    barcode: null,
    brand: null,
    uom_id: null,
    uom_symbol: null,
    image_url: null,
    is_stub: false,
  };
}

interface PayloadInput {
  mode: ProductionMode;
  selected: ProductOption | null;
  parsedQty: number;
  source: RunSource;
  /** What went in, once it can be estimated. */
  stated: IngredientRunInput | null;
  storageId: string;
  productionDate: string;
  notes: string;
  outputLotName: string;
  preselectedProduct?: PreselectedProduct;
}

function buildPayload({
  mode,
  selected,
  parsedQty,
  source,
  stated,
  storageId,
  productionDate,
  notes,
  outputLotName,
  preselectedProduct,
}: PayloadInput): ProductionOrderCreateInput | null {
  if (!selected || !storageId) return null;
  const hasQty = !Number.isNaN(parsedQty) && parsedQty > 0;
  let size: Pick<
    ProductionOrderCreateInput,
    "planned_qty" | "from_ingredients"
  > | null = null;
  if (source === "output" && hasQty) size = { planned_qty: String(parsedQty) };
  if (source === "ingredients" && stated) size = { from_ingredients: stated };
  if (!size) return null;
  return {
    output_template_id: selected.product_template_id,
    ...size,
    output_location_id: storageId,
    notes: notes.trim() || null,
    output_lot_name: outputLotName.trim() || null,
    // A plan is for a day — the day it appears in To do. A run already
    // made is dated by its recording.
    ...(mode === "planned" && productionDate
      ? { production_date: productionDate }
      : {}),
    // Link the order to the source formula only while the preselected
    // product is still the selected one — a changed product has no recipe.
    ...(recipeOf(selected, preselectedProduct) !== undefined
      ? { recipe_id: recipeOf(selected, preselectedProduct) }
      : {}),
  };
}

/** The formula the form was opened from, while its product is still selected. */
function recipeOf(
  selected: ProductOption,
  preselected: PreselectedProduct | undefined,
): string | null | undefined {
  return preselected &&
    selected.product_template_id === preselected.output_template_id
    ? (preselected.recipe_id ?? null)
    : undefined;
}

/** The run the ingredient batch plan is asked for, once the form names one. */
function batchQueryOf(
  payload: ProductionOrderCreateInput | null,
): IngredientBatchQuery | null {
  if (!payload) return null;
  return {
    output_template_id: payload.output_template_id,
    ...(payload.from_ingredients
      ? { from_ingredients: payload.from_ingredients }
      : { planned_qty: String(payload.planned_qty) }),
    output_location_id: payload.output_location_id,
    recipe_id: payload.recipe_id ?? null,
  };
}

/** The run the preview asks about: the form's own, plus what it really used. */
function previewRequestOf(
  payload: ProductionOrderCreateInput | null,
  usedKey: string,
): ProductionPreviewInput | null {
  if (!payload) return null;
  const used = usedKey ? (JSON.parse(usedKey) as UsedIngredient[]) : [];
  return used.length > 0 ? { ...payload, used } : payload;
}

/** What the form still needs of the quantity, or null when it has a usable one.
 *  Nothing is planned in "Already made": the question there is how much came out. */
function missingQuantityHint(
  t: (key: string) => string,
  mode: ProductionMode,
  quantity: number,
): string | null {
  if (!Number.isNaN(quantity) && quantity > 0) return null;
  return t(
    mode === "made" ? "create.hints.quantityMade" : "create.hints.quantity",
  );
}

/** What the form still needs before the run can be previewed and saved. */
function missingRequirements(
  t: (key: string) => string,
  has: {
    product: boolean;
    ingredients: boolean;
    quantity: string | null;
    storage: boolean;
  },
): string[] {
  return [
    has.product ? null : t("create.hints.product"),
    has.ingredients ? null : t("fromIngredients.requirement"),
    has.quantity,
    has.storage ? null : t("create.hints.storage"),
  ].filter((requirement) => requirement !== null);
}

/**
 * The output's unit as the form shows it, and one batch of the recipe said
 * beside the quantity of a run sized by it.
 */
function outputWords(
  t: TFunction<"maker">,
  {
    mode,
    preview: answer,
    templateId,
    symbol,
    fromIngredients,
  }: {
    mode: ProductionMode;
    preview: ProductionPreviewResponse | undefined;
    /** The product chosen now: an answer about another one says nothing. */
    templateId: string | undefined;
    symbol: string | null;
    fromIngredients: boolean;
  },
) {
  // Until the answer for a newly chosen product lands, the last one stays on
  // screen; its batch and unit are another product's.
  const preview =
    answer?.output_template_id === templateId ? answer : undefined;
  const unit = preview?.planned_uom_symbol ?? symbol;
  const label = unit ? unitLabel(t, unit) : null;
  // The recipe is written per batch; the person writes what came out.
  const batchYield = preview?.batch_yield_qty;
  if (fromIngredients || !batchYield) {
    return { unit: label, batchHint: undefined };
  }
  // The hint's sentence ends the batch with its own full stop, and a unit
  // written "szt." brings one of its own: one is enough. The figure is the
  // yield a run plans at, so it matches the recipe header and the cost tab.
  const batch = formatQuantityLocalized(
    t,
    plannedYieldQty(batchYield),
    unit,
  ).replace(/\.$/, "");
  return {
    unit: label,
    batchHint:
      mode === "made"
        ? t("create.batchHintMade", { batch })
        : t("create.batchHintPlanned", { batch }),
  };
}

/**
 * What the form's run takes and costs. Asked for the product, the size and
 * the location — what the run needs depends on those, not on the notes or
 * the day — and debounced as text, since a fresh object every render never
 * settles.
 */
function useRunPreview(
  open: boolean,
  payload: ProductionOrderCreateInput | null,
  /** What came out of a run recorded as made. */
  made: number | null,
) {
  // A made run from ingredients costs a unit of what came out.
  const actualQty =
    payload?.from_ingredients && made !== null && made > 0
      ? String(made)
      : undefined;
  const previewKey = useDebounce(
    payload
      ? JSON.stringify({
          output_template_id: payload.output_template_id,
          planned_qty: payload.planned_qty,
          from_ingredients: payload.from_ingredients,
          actual_qty: actualQty,
          output_location_id: payload.output_location_id,
          recipe_id: payload.recipe_id,
        })
      : null,
    300,
  );
  const previewPayload = useMemo<ProductionOrderCreateInput | null>(
    () => (previewKey ? JSON.parse(previewKey) : null),
    [previewKey],
  );
  return {
    previewPayload,
    preview: useProductionPreview(open ? previewPayload : null),
  };
}

/**
 * Whether a run of the recipe starts from what goes on the scale: its output
 * is weighed, and so is every line the rest follows — 2.4 kg of meat says
 * how much bacon, while nobody sizes a tray of rolls by its flour. Undefined
 * while the recipe has not answered.
 *
 * One batch of the recipe is asked for as soon as a product is chosen, so its
 * refusal is also the first word that the product has no recipe at all —
 * before a place and an amount let the run's preview say the same.
 */
function useCountsFromWeight(
  output: { templateId: string; recipeId: string | null } | null,
): { byWeight: boolean | undefined; noRecipe: boolean } {
  const batch = useRunEstimate(
    output
      ? { output_template_id: output.templateId, recipe_id: output.recipeId }
      : null,
  );
  const { data: uoms } = useFlatUoms();
  const { data: categories } = useUoms();
  const noRecipe =
    output !== null &&
    extractApiErrorCode(batch.error) === "PRODUCTION_NO_RECIPE";
  if (!output) return { byWeight: undefined, noRecipe };
  if (batch.isError) return { byWeight: false, noRecipe };
  if (!batch.data || batch.isPlaceholderData || !uoms || !categories) {
    return { byWeight: undefined, noRecipe };
  }
  const symbol = batch.data.output_uom_symbol;
  const unit = uoms.find((each) => each.symbol === symbol);
  const base = baseLines(batch.data.ingredients ?? []);
  const byWeight =
    getUomCategoryName(categories, unit?.id) === "Weight" &&
    base.length > 0 &&
    base.every((line) => line.grams_per_unit != null);
  return { byWeight, noRecipe };
}

/**
 * What the run is sized by: what the person chose, else what the recipe asks
 * for — what goes in for something weighed, what comes out for the rest. A
 * quantity typed before the recipe answered keeps the form as it was typed.
 */
function useRunSize(
  open: boolean,
  selected: ProductOption | null,
  preselected: PreselectedProduct | undefined,
) {
  const [chosen, setSource] = useState<RunSource | null>(null);
  const [qty, setQty] = useState("");
  const { byWeight, noRecipe } = useCountsFromWeight(
    open && selected
      ? {
          templateId: selected.product_template_id,
          recipeId: recipeOf(selected, preselected) ?? null,
        }
      : null,
  );

  useEffect(() => {
    if (open) return;
    setQty("");
    setSource(null);
  }, [open]);

  useEffect(() => {
    if (!open || !preselected) return;
    // A quantity asked for is of what comes out; an earlier batch made again
    // starts from what it put in.
    if (preselected.quantity) {
      setQty(preselected.quantity);
      setSource("output");
    }
    if (preselected.like) setSource("ingredients");
  }, [open, preselected]);

  const source: RunSource = chosen ?? (byWeight ? "ingredients" : "output");
  return {
    source,
    setSource,
    noRecipe,
    qty,
    setQty: (value: string) => {
      setQty(value);
      if (selected && byWeight === undefined) {
        setSource((now) => now ?? "output");
      }
    },
  };
}

/** The product whose recipe the ingredients come from; none while closed. */
function ingredientSubject(
  open: boolean,
  selected: ProductOption | null,
  preselectedProduct: PreselectedProduct | undefined,
) {
  if (!open || !selected) return null;
  return {
    templateId: selected.product_template_id,
    recipeId: recipeOf(selected, preselectedProduct) ?? null,
  };
}

/** The batch made again is the start only while its product is selected. */
function batchMadeAgain(
  selected: ProductOption | null,
  preselectedProduct: PreselectedProduct | undefined,
) {
  if (!selected || recipeOf(selected, preselectedProduct) === undefined) {
    return undefined;
  }
  return preselectedProduct?.like;
}

/**
 * The production sheet's form: what is being recorded, where, how much, and
 * the live preview of what that run takes.
 */
export function useProductionForm(
  open: boolean,
  /** What the stock picker offers (`useLocationOffer`): how many places, and
   * the first two — enough to take the only one there is. */
  offer: { total: number | undefined; first: { id: string }[] },
  preselectedProduct: PreselectedProduct | undefined,
  /** The mode a fresh form opens in: a screen that is about planning opens it as a plan. */
  startAs: ProductionMode,
) {
  const { t } = useTranslation("maker");
  // Recording a run already made posts stock, which only an account that may
  // write items can do; everyone else plans.
  const canRecordMade = useCanWrite("items");
  const [chosenMode, setMode] = useState<ProductionMode>(startAs);
  const mode: ProductionMode = canRecordMade ? chosenMode : "planned";
  const [selected, setSelected] = useState<ProductOption | null>(null);
  const { source, setSource, noRecipe, qty, setQty } = useRunSize(
    open,
    selected,
    preselectedProduct,
  );
  const [storageId, setStorageId] = useState("");
  const [productionDate, setProductionDate] = useState(todayIso);
  const [notes, setNotes] = useState("");
  const [outputLotName, setOutputLotName] = useState("");
  // The best-before the person typed; null follows the proposal (today plus
  // the product's shelf life) until they change it.
  const [typedBestBefore, setBestBefore] = useState<string | null>(null);

  useEffect(() => {
    if (open) return;
    setBestBefore(null);
    setMode(startAs);
    setSelected(null);
    setStorageId("");
    setProductionDate(todayIso());
    setNotes("");
    setOutputLotName("");
  }, [open, startAs]);

  // The only warehouse location is the answer; asking for it is a chore.
  const onlyStorageId = offer.total === 1 ? offer.first[0].id : null;
  useEffect(() => {
    if (open && onlyStorageId && storageId === "") setStorageId(onlyStorageId);
  }, [open, onlyStorageId, storageId]);

  // Pre-select the output product when the sheet was opened from a
  // formula card. The product stays changeable via the Change button.
  useEffect(() => {
    if (!open || !preselectedProduct) return;
    setSelected(preselectedOption(preselectedProduct));
    if (preselectedProduct.mode) setMode(preselectedProduct.mode);
  }, [open, preselectedProduct]);

  const parsedQty = Number(qty);
  const fromIngredients = source === "ingredients";
  const ingredients = useIngredientRun(
    ingredientSubject(open, selected, preselectedProduct),
    fromIngredients,
    batchMadeAgain(selected, preselectedProduct),
  );
  // A plan from ingredients asks no quantity: it is what they give.
  const asksQuantity = !fromIngredients || mode === "made";
  const requirements = missingRequirements(t, {
    product: selected !== null,
    ingredients: !fromIngredients || ingredients.planned !== null,
    quantity: asksQuantity ? missingQuantityHint(t, mode, parsedQty) : null,
    storage: storageId !== "",
  });

  const payload = buildPayload({
    mode,
    selected,
    parsedQty,
    source,
    stated: ingredients.input,
    storageId,
    productionDate,
    notes,
    outputLotName,
    preselectedProduct,
  });
  // The recipe's own answer: what the run takes, and the rule a difference
  // from it follows. The list below it is read through what was typed.
  const { previewPayload, preview: recipePreview } = useRunPreview(
    open,
    payload,
    mode === "made" ? parsedQty : null,
  );
  // A run already made says which batches it took; a plan decides that when
  // it closes.
  const plannedBatches = useBatchChoice(
    open && mode === "made" ? batchQueryOf(previewPayload) : null,
  );
  // What each ingredient really used, starting at what the run takes. A run
  // from ingredients states that already, in the fields above.
  const used = useUsedIngredients(
    useMemo(
      () => (fromIngredients ? [] : rowsFromPlans(plannedBatches.plans)),
      [fromIngredients, plannedBatches.plans],
    ),
    recipePreview.data?.consumption_rule,
  );
  const batches = withUsedAmounts(plannedBatches, used.amounts);
  // The preview the form shows follows the same amounts the save will send,
  // so "will leave stock" and the cost are not the recipe's answer to a
  // different question. Typed as text, debounced like the run itself.
  const usedKey = useDebounce(JSON.stringify(used.payload), 300);
  const previewRequest = useMemo(
    () => previewRequestOf(previewPayload, usedKey),
    [previewPayload, usedKey],
  );
  const preview = useProductionPreview(open ? previewRequest : null);
  const bestBefore =
    typedBestBefore ?? keepsUntil(preview.data?.shelf_life_days, todayIso());

  const { unit, batchHint } = outputWords(t, {
    mode,
    preview: preview.data,
    templateId: selected?.product_template_id,
    symbol:
      ingredients.estimate?.output_uom_symbol ?? selected?.uom_symbol ?? null,
    fromIngredients,
  });

  return {
    mode,
    setMode,
    canRecordMade,
    selected,
    /** Another product, sized the way its own recipe asks. */
    setSelected: (product: ProductOption | null) => {
      setSelected(product);
      setSource(null);
    },
    qty,
    setQty,
    parsedQty,
    source,
    setSource,
    asksQuantity,
    ingredients,
    storageId,
    setStorageId,
    productionDate,
    setProductionDate,
    notes,
    setNotes,
    outputLotName,
    setOutputLotName,
    bestBefore,
    setBestBefore,
    shelfLifeDays: preview.data?.shelf_life_days ?? null,
    batches,
    used,
    requirements,
    canPreview: requirements.length === 0,
    /** The product has no recipe: nothing to run, price or preview from. */
    noRecipe: noRecipe || preview.data?.recipe_state === "no_recipe",
    payload,
    preview,
    unit,
    batchHint,
  };
}

export type ProductionForm = ReturnType<typeof useProductionForm>;

export interface ShortageState {
  variant: "warning" | "danger";
  shortages: ShortageEntry[];
}

/**
 * Saving the sheet: a run already made in one step, a plan as a draft
 * through the shortage strategy (warn, then "create anyway"; block).
 */
export function useProductionSave(
  form: ProductionForm,
  {
    onClose,
    onSuccess,
  }: { onClose: () => void; onSuccess?: (id: string) => void },
) {
  const { t } = useTranslation("maker");
  const navigate = useNavigate();
  const createMutation = useCreateProductionOrder();
  const madeMutation = useRecordMadeProduction();
  const [shortageState, setShortageState] = useState<ShortageState | null>(
    null,
  );

  function finish(orderId: string, message: string) {
    setShortageState(null);
    toast.success(message);
    onClose();
    if (onSuccess) onSuccess(orderId);
    else navigate(`/maker/production/${orderId}`);
  }

  function refuse(err: unknown, confirmShortage: boolean) {
    const shortageInfo = parseShortageError(err);
    // A run already made is refused only for a line whose unit cannot be
    // compared with its stock; a plan by the shortage strategy.
    if (
      shortageInfo &&
      (shortageInfo.error !== "shortage_warning" || !confirmShortage)
    ) {
      setShortageState({
        variant:
          shortageInfo.error === "shortage_warning" ? "warning" : "danger",
        shortages: shortageInfo.shortages,
      });
      return;
    }
    toast.error(extractApiError(err, t("create.errors.create")));
  }

  function save(confirmShortage = false) {
    const payload = form.payload;
    if (!payload) {
      toast.error(t("create.errors.missingFields"));
      return;
    }
    if (form.mode === "made") {
      const made = {
        ...payload,
        // A run sized by its output says what came out in `planned_qty`.
        ...(payload.from_ingredients && {
          actual_qty: String(form.parsedQty),
        }),
        best_before: form.bestBefore || null,
        ingredient_lots: form.batches.payload,
        ...(form.used.payload.length > 0 && {
          used: form.used.payload,
          confirm_difference: form.used.confirmDifference,
        }),
      };
      madeMutation.mutate(made, {
        onSuccess: (order) => finish(order.id, t("create.successMade")),
        onError: (err) => refuse(err, false),
      });
      return;
    }
    createMutation.mutate(
      { ...payload, confirm_shortage: confirmShortage },
      {
        onSuccess: (order) => finish(order.id, t("create.success")),
        onError: (err) => refuse(err, confirmShortage),
      },
    );
  }

  return {
    save,
    isSaving: createMutation.isPending || madeMutation.isPending,
    shortageState,
    setShortageState,
  };
}
