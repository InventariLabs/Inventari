import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useCanWrite } from "@/hooks/useCanWrite";
import { extractApiErrorCode } from "@/lib/errors";
import { keepsUntil, useDebounce } from "@/module-sdk";
import { formatDecimalQty, todayIso } from "@/utils/formatters";
import {
  useProductionOrders,
  useProductionPreview,
} from "@/modules/maker/hooks/useProduction";
import { useBatchChoice } from "@/modules/maker/hooks/useBatchChoice";
import { useUsedIngredients } from "@/modules/maker/hooks/useUsedIngredients";
import { useIngredientRun } from "@/modules/maker/hooks/useIngredientRun";
import { useRunEstimate } from "@/modules/maker/hooks/useEstimate";
import { withUsedAmounts } from "@/modules/maker/lib/batchChoice";
import { asLine, asUsed } from "@/modules/maker/lib/typedQty";
import { rowsFromPlans } from "@/modules/maker/lib/usedIngredients";
import { plannedYieldQty } from "@/modules/maker/lib/plannedYield";
import { outputKind } from "@/modules/maker/lib/outputUnit";
import { referenceOf } from "@/modules/maker/lib/madeAgain";
import { baseLines, type Reference } from "@/modules/maker/lib/scaleRun";
import { useUoms } from "@/modules/shared/hooks/useUoms";
import type { IngredientBatchQuery } from "@/modules/maker/api/batches";
import type {
  EstimateIngredient,
  IngredientRunInput,
  ProductionOrder,
  ProductionOrderCreateInput,
  ProductionPreviewInput,
  UsedIngredient,
} from "@/modules/maker/types/maker";

/** What sizes a run: how much it should make, or what goes into it. */
export type RunSource = "output" | "ingredients";

/**
 * What saving the start does: take the ingredients now, keep the run for a
 * later day, or record one that is already finished.
 */
export type StartKind = "started" | "planned" | "made";

/** What the start was opened for. */
export interface StartRequest {
  output_template_id: string;
  name: string;
  recipe_id?: string | null;
  /** A quantity to start from, e.g. what a reorder alert asks to make. */
  quantity?: string;
  /**
   * What an earlier run put in: the start is sized by what goes in, each line
   * starting at that run's quantity.
   */
  like?: Reference;
  /** The day proposed, where it is not today. */
  day?: string;
}

/** What the location picker offers: how many places, and the first two. */
interface LocationsOffered {
  total: number | undefined;
  first: { id: string }[];
}

/**
 * The recipe as the first question needs it. A run whose output is weighed or
 * measured starts from what there is of its main ingredient; a counted one from
 * how many. One batch of the recipe is asked for, so its refusal is also the
 * first word that the product has no recipe.
 */
function useRecipeShape(templateId: string, recipeId: string | null) {
  const batch = useRunEstimate({
    output_template_id: templateId,
    recipe_id: recipeId,
  });
  const { data: categories } = useUoms();
  const noRecipe = extractApiErrorCode(batch.error) === "PRODUCTION_NO_RECIPE";
  const shape = {
    lines: batch.data?.ingredients ?? [],
    noRecipe,
    recipeId: batch.data?.recipe_id ?? recipeId,
    batchYield: batch.data?.batch_yield_qty ?? null,
    unit: batch.data?.output_uom_symbol ?? null,
    /** The recipe could not be read; a failed re-read keeps the one at hand. */
    error: batch.data || noRecipe ? null : batch.error,
    retry: () => void batch.refetch(),
  };
  if (batch.isError && !batch.data) {
    return { ...shape, asksMain: false, hasMain: false };
  }
  if (!batch.data || batch.isPlaceholderData || !categories) {
    return { ...shape, asksMain: undefined, hasMain: false };
  }
  // A recipe with something to size a run by can be asked either way; which
  // is asked first depends on how the output is measured.
  const hasMain = baseLines(batch.data.ingredients ?? []).length > 0;
  return {
    ...shape,
    hasMain,
    asksMain:
      hasMain &&
      outputKind(categories, batch.data.output_uom_symbol) !== "count",
  };
}

/** A run already saved keeps the way it was sized. */
function sourceOf(
  order: ProductionOrder | undefined,
  chosen: RunSource | null,
  request: StartRequest,
  asksMain: boolean | undefined,
): RunSource {
  if (order) return order.from_ingredients ? "ingredients" : "output";
  if (chosen) return chosen;
  if (request.quantity) return "output";
  if (request.like || asksMain) return "ingredients";
  return "output";
}

/** A plan's day stands until it is past. */
function proposedDay(
  request: StartRequest,
  order: ProductionOrder | undefined,
  today: string,
): string {
  if (request.day) return request.day;
  const planned = order?.production_date;
  return planned && planned > today ? planned : today;
}

/**
 * Where the output goes without asking: the saved run's place, the only place
 * there is, or where this product went last time.
 */
function useDefaultLocation(
  templateId: string,
  offer: LocationsOffered,
  order: ProductionOrder | undefined,
): string {
  const several = offer.total !== undefined && offer.total > 1;
  const { data: last } = useProductionOrders(
    { output_template_id: templateId, limit: 1 },
    { enabled: !order && several },
  );
  if (order) return order.output_location_id;
  if (offer.total === 1) return offer.first[0].id;
  return several ? (last?.items[0]?.output_location_id ?? "") : "";
}

interface PayloadInput {
  kind: StartKind;
  request: StartRequest;
  size: Pick<
    ProductionOrderCreateInput,
    "planned_qty" | "from_ingredients"
  > | null;
  storageId: string;
  day: string;
  notes: string;
  lot: string;
}

function buildPayload({
  kind,
  request,
  size,
  storageId,
  day,
  notes,
  lot,
}: PayloadInput): ProductionOrderCreateInput | null {
  if (!storageId || !size) return null;
  return {
    output_template_id: request.output_template_id,
    ...size,
    output_location_id: storageId,
    notes: notes.trim() || null,
    output_lot_name: lot.trim() || null,
    // A run already made is dated by its recording.
    ...(kind !== "made" && day ? { production_date: day } : {}),
    ...(request.recipe_id ? { recipe_id: request.recipe_id } : {}),
  };
}

function sizeOf(
  source: RunSource,
  qty: string,
  stated: IngredientRunInput | null,
): PayloadInput["size"] {
  if (source === "ingredients") {
    return stated ? { from_ingredients: stated } : null;
  }
  return Number(qty) > 0 ? { planned_qty: String(Number(qty)) } : null;
}

/** The run the ingredient batch plan is asked for. */
function batchQueryOf(
  payload: ProductionOrderCreateInput | null,
  order: ProductionOrder | undefined,
  changed: boolean,
): IngredientBatchQuery | null {
  if (!payload) return null;
  const run = {
    output_template_id: payload.output_template_id,
    output_location_id: payload.output_location_id,
    recipe_id: payload.recipe_id ?? order?.recipe_id ?? null,
  };
  // A saved run asked about as saved leaves what it holds out of the count.
  if (order && !changed) {
    return {
      ...run,
      planned_qty: String(order.planned_qty),
      order_id: order.id,
    };
  }
  return {
    ...run,
    ...(payload.from_ingredients
      ? { from_ingredients: payload.from_ingredients }
      : { planned_qty: String(payload.planned_qty) }),
  };
}

/**
 * What the run takes and costs. Asked for the product, the size and the
 * location, not the notes or the day, and debounced as text, since a fresh
 * object every render never settles.
 */
function useRunPreview(
  payload: ProductionOrderCreateInput | null,
  /** What came out of a run recorded as made. */
  made: string,
) {
  // A made run from ingredients costs a unit of what came out.
  const actualQty =
    payload?.from_ingredients && Number(made) > 0 ? made : undefined;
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
  return { previewPayload, preview: useProductionPreview(previewPayload) };
}

/** The preview follows the amounts the save will send. */
function withUsed(
  payload: ProductionOrderCreateInput | null,
  usedKey: string,
): ProductionPreviewInput | null {
  if (!payload) return null;
  const used = usedKey ? (JSON.parse(usedKey) as UsedIngredient[]) : [];
  return used.length > 0 ? { ...payload, used } : payload;
}

/** Whether what the page shows differs from the run as saved. */
function changedFrom(
  order: ProductionOrder | undefined,
  now: {
    source: RunSource;
    qty: string;
    stated: boolean;
    day: string;
    today: string;
    notes: string;
  },
) {
  if (!order) return { resized: false, any: false };
  const resized =
    now.source === "ingredients"
      ? now.stated
      : Number(now.qty) !== Number(order.planned_qty);
  const moved = now.day > now.today && now.day !== order.production_date;
  return {
    resized,
    any: resized || moved || now.notes !== (order.notes ?? ""),
  };
}

/** What is typed on the page, each over what it starts at. */
function useStartFields(
  request: StartRequest,
  order: ProductionOrder | undefined,
  today: string,
  batchYield: string | null,
) {
  const [typedQty, setQty] = useState<string | null>(null);
  const qty =
    typedQty ??
    (order
      ? formatDecimalQty(order.planned_qty)
      : (request.quantity ?? plannedYieldQty(batchYield)));
  // What came out of a finished run sized by what went in.
  const [cameOut, setCameOut] = useState("");
  const [typedDay, setDay] = useState<string | null>(null);
  const [made, setMade] = useState(false);
  const [typedNotes, setNotes] = useState<string | null>(null);
  const notes = typedNotes ?? order?.notes ?? "";
  const [lot, setLot] = useState(order?.output_lot_name ?? "");
  // Null follows the proposal (today plus the product's shelf life).
  const [typedBestBefore, setBestBefore] = useState<string | null>(null);
  return {
    qty,
    setQty,
    typedQty,
    cameOut,
    setCameOut,
    day: typedDay ?? proposedDay(request, order, today),
    setDay,
    typedDay,
    made,
    setMade,
    notes,
    setNotes,
    lot,
    setLot,
    typedBestBefore,
    setBestBefore,
  };
}

/** Where the output goes: the place picked, else the one known without asking. */
function useOutputLocation(
  templateId: string,
  offer: LocationsOffered,
  order: ProductionOrder | undefined,
) {
  const [picked, setStorageId] = useState("");
  const known = useDefaultLocation(templateId, offer, order);
  return {
    storageId: picked || known,
    /** The place was filled in without asking. */
    storageDefaulted: known !== "",
    setStorageId,
  };
}

function kindOf(day: string, today: string, made: boolean, takes: boolean) {
  if (!takes) return "planned" as StartKind;
  if (made) return "made" as StartKind;
  return (day > today ? "planned" : "started") as StartKind;
}

/**
 * What the run takes from stock: the preview of the payload, the batches it
 * comes from and what each ingredient really used.
 */
function useTaking({
  payload,
  kind,
  source,
  order,
  resized,
  madeQty,
}: {
  payload: ProductionOrderCreateInput | null;
  kind: StartKind;
  source: RunSource;
  order: ProductionOrder | undefined;
  resized: boolean;
  madeQty: string;
}) {
  const { previewPayload, preview: recipePreview } = useRunPreview(
    payload,
    kind === "made" ? madeQty : "",
  );
  // A plan decides its batches when it closes.
  const batchQuery = batchQueryOf(previewPayload, order, resized);
  const plannedBatches = useBatchChoice(kind === "planned" ? null : batchQuery);
  // What each ingredient really used, starting at what the run takes. A run
  // from ingredients states that already, line by line.
  const used = useUsedIngredients(
    useMemo(
      () =>
        source === "ingredients" ? [] : rowsFromPlans(plannedBatches.plans),
      [source, plannedBatches.plans],
    ),
    recipePreview.data?.consumption_rule,
  );
  const usedKey = useDebounce(JSON.stringify(used.payload), 300);
  const previewRequest = useMemo(
    () => withUsed(previewPayload, usedKey),
    [previewPayload, usedKey],
  );
  return {
    batches: withUsedAmounts(plannedBatches, used.amounts),
    used,
    // Until the plan is of the run as it stands, an amount typed by hand is
    // compared with what another size would take.
    settling:
      Object.keys(used.values).length > 0 &&
      (plannedBatches.isStale ||
        JSON.stringify(batchQueryOf(payload, order, resized)) !==
          JSON.stringify(batchQuery)),
    preview: useProductionPreview(previewRequest),
  };
}

/**
 * Asking the other way round. The figure asked for is another one, but what was
 * corrected of the other ingredients is what goes in either way, so it comes
 * along.
 */
function useSwitchSource(
  lines: EstimateIngredient[],
  reference: Reference | undefined,
  ingredients: ReturnType<typeof useIngredientRun>,
  used: ReturnType<typeof useUsedIngredients>,
  setSource: (source: RunSource) => void,
) {
  return (source: RunSource) => {
    const main = new Set(
      baseLines(lines, reference).map((line) => line.template_id),
    );
    if (source === "ingredients") {
      ingredients.carry(
        Object.fromEntries(
          lines.flatMap((line) => {
            const typed = used.typed[line.template_id];
            if (!typed && main.has(line.template_id)) return [];
            return [[line.template_id, typed ? asLine(line, typed) : null]];
          }),
        ),
      );
    } else {
      used.carry(
        Object.fromEntries(
          ingredients.rows
            .filter((row) => !row.isBase)
            .map((row) => [
              row.line.template_id,
              row.edited ? asUsed(row.line, row) : null,
            ]),
        ),
      );
    }
    setSource(source);
  };
}

type PreviewData = ReturnType<typeof useProductionPreview>["data"];

/** What the preview and the recipe say about the run, before it is saved. */
function factsOf(
  preview: PreviewData,
  shape: ReturnType<typeof useRecipeShape>,
  ingredients: ReturnType<typeof useIngredientRun>,
) {
  return {
    noRecipe: shape.noRecipe || preview?.recipe_state === "no_recipe",
    emptyRecipe: preview?.recipe_state === "empty",
    unit:
      preview?.planned_uom_symbol ??
      ingredients.estimate?.output_uom_symbol ??
      shape.unit,
  };
}

/** Whether stock of some ingredient cannot be counted in the recipe's unit. */
function hasUnmeasurable(preview: PreviewData): boolean {
  return (preview?.ingredients ?? []).some((each) => each.shortage === null);
}

/** Whether leaving the page would lose something typed. */
function isDirty(
  order: ProductionOrder | undefined,
  changed: ReturnType<typeof changedFrom>,
  fields: ReturnType<typeof useStartFields>,
  stated: boolean,
): boolean {
  if (order) return changed.any || fields.typedDay !== null;
  const sized =
    fields.typedQty !== null || stated || Number(fields.cameOut) > 0;
  return sized || fields.notes !== "" || fields.lot !== "";
}

/** Why the run cannot be saved as it stands, or null. */
function missingReason(
  t: TFunction<"maker">,
  run: {
    kind: StartKind;
    source: RunSource;
    noRecipe: boolean;
    emptyRecipe: boolean;
    estimated: boolean;
    qty: string;
    madeQty: string;
    storageId: string;
    unmeasurable: boolean;
  },
): string | null {
  if (run.noRecipe) return t("create.submitNeedsBom");
  if (run.emptyRecipe && run.kind !== "planned") {
    return t("create.submitNeedsIngredients");
  }
  if (run.source === "ingredients" && !run.estimated) {
    return t("fromIngredients.requirement");
  }
  if (run.source === "output" && !(Number(run.qty) > 0)) {
    return t(
      run.kind === "made"
        ? "create.hints.quantityMade"
        : "create.hints.quantity",
    );
  }
  if (run.kind === "made" && !(Number(run.madeQty) > 0)) {
    return t("create.hints.quantityMade");
  }
  if (!run.storageId) return t("create.hints.storage");
  if (run.kind !== "planned" && run.unmeasurable) {
    return t("create.needs.unmeasurable");
  }
  return null;
}

/**
 * The first step of a run: what is asked, what goes in, when and where, with
 * the live preview of what that takes.
 */
export function useStartForm(
  request: StartRequest,
  offer: LocationsOffered,
  /** The planned run being started, where there is one. */
  order?: ProductionOrder,
) {
  const { t } = useTranslation("maker");
  // Taking ingredients and recording a finished run write stock; without the
  // right to write it, a run can only be planned.
  const canTakeStock = useCanWrite("items");
  const today = todayIso();
  const recipeId = order?.recipe_id ?? request.recipe_id ?? null;
  const shape = useRecipeShape(request.output_template_id, recipeId);

  const [chosenSource, setSource] = useState<RunSource | null>(null);
  const source = sourceOf(order, chosenSource, request, shape.asksMain);
  const ingredients = useIngredientRun(
    { templateId: request.output_template_id, recipeId },
    source === "ingredients",
    order ? referenceOf(order) : request.like,
  );

  const fields = useStartFields(request, order, today, shape.batchYield);
  const { qty, cameOut, day, notes, lot } = fields;
  const kind = kindOf(day, today, fields.made, canTakeStock);
  const location = useOutputLocation(request.output_template_id, offer, order);
  const { storageId } = location;

  const changed = changedFrom(order, {
    source,
    qty,
    stated: ingredients.isTouched,
    day,
    today,
    notes,
  });
  const payload = buildPayload({
    kind,
    request,
    size: sizeOf(source, qty, ingredients.input),
    storageId,
    day,
    notes,
    lot,
  });
  const madeQty = source === "ingredients" ? cameOut : qty;
  const { batches, used, preview, settling } = useTaking({
    payload,
    kind,
    source,
    order,
    resized: changed.resized,
    madeQty,
  });

  const switchSource = useSwitchSource(
    shape.lines,
    request.like,
    ingredients,
    used,
    setSource,
  );

  const facts = factsOf(preview.data, shape, ingredients);
  const { noRecipe, emptyRecipe } = facts;

  return {
    ...fields,
    ...location,
    request,
    order,
    today,
    /** False until the recipe has said what the first question is. */
    ready: order !== undefined || shape.asksMain !== undefined,
    kind,
    canTakeStock,
    /** A new run has nothing to show without its recipe; a saved one has. */
    recipeError: order ? null : shape.error,
    retryRecipe: shape.retry,
    source,
    /** Ask the other way round: what goes in, or how much should come out. */
    setSource: switchSource,
    canAskMain: order === undefined && shape.hasMain,
    /** The output is weighed or measured, not counted. */
    weighed: shape.asksMain === true,
    batchYield: shape.batchYield,
    madeQty,
    ingredients,
    recipeId: ingredients.recipeId ?? shape.recipeId,
    bestBefore:
      fields.typedBestBefore ??
      keepsUntil(preview.data?.shelf_life_days, today),
    batches,
    used,
    /** What the run takes is still being read for its new size. */
    settling,
    payload,
    preview,
    ...facts,
    missing: missingReason(t, {
      kind,
      source,
      noRecipe,
      emptyRecipe,
      estimated: ingredients.planned !== null,
      qty,
      madeQty,
      storageId,
      unmeasurable: hasUnmeasurable(preview.data),
    }),
    changed,
    dirty: isDirty(order, changed, fields, ingredients.isTouched),
  };
}

export type StartForm = ReturnType<typeof useStartForm>;
