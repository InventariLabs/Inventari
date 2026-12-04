import { useEffect, useMemo, useState } from "react";
import { useDebounce } from "@/module-sdk";
import { useRunEstimate } from "@/modules/maker/hooks/useEstimate";
import {
  baseLines,
  scaleFactor,
  scaledQty,
  type Reference,
  type StandIn,
  type Typed,
} from "@/modules/maker/lib/scaleRun";
import type {
  EstimateIngredient,
  EstimateMethod,
  EstimateRequest,
  IngredientRunInput,
} from "@/modules/maker/types/maker";

/** One ingredient as the form holds it. */
export interface StatedRow {
  line: EstimateIngredient;
  qty: string;
  uomId: string | null;
  /** The product filling a class, when it is not the line's own. */
  product: StandIn | null;
  /** The person typed this quantity: it stays as typed. */
  edited: boolean;
  /** The rest of the run is counted from this line. */
  isBase: boolean;
}

function isStated(row: StatedRow): boolean {
  const qty = row.qty.trim();
  return qty !== "" && Number(qty) >= 0;
}

/**
 * Each ingredient as the form shows it: what the person typed stays as
 * typed; every other line follows the base — the meat — in proportion, from
 * one batch of the recipe or from the batch it is made again like.
 */
function rowsOf(
  lines: EstimateIngredient[],
  typed: Record<string, Typed>,
  reference: Reference,
): StatedRow[] {
  const factor = scaleFactor(lines, typed, reference);
  const base = new Set(
    baseLines(lines, reference).map((line) => line.template_id),
  );
  return lines.map((line) => {
    const own = line.uom_id ?? null;
    const entry = typed[line.template_id];
    const uomId = entry?.uomId ?? own;
    const edited = entry?.qty !== undefined;
    const product =
      entry?.product !== undefined
        ? entry.product
        : (reference[line.template_id]?.product ?? null);
    return {
      line,
      qty: edited
        ? (entry.qty ?? "")
        : scaledQty(line, factor, uomId, reference),
      uomId,
      product,
      edited,
      isBase: base.has(line.template_id),
    };
  });
}

const NO_REFERENCE: Reference = {};

/** What the rows state, or null while a quantity is missing. */
function statedOf(
  rows: StatedRow[],
  method: EstimateMethod,
): IngredientRunInput | null {
  if (rows.length === 0 || !rows.every(isStated)) return null;
  return {
    method,
    ingredients: rows.map((row) => ({
      template_id: row.product?.id ?? row.line.template_id,
      qty: row.qty.trim(),
      uom_id: row.uomId,
      ...(row.product ? { fills: row.line.template_id } : {}),
    })),
  };
}

/**
 * The estimate of what the fields say: asked a moment after they stop
 * changing, and `planned` only once the answer is of exactly those fields.
 */
function useLiveEstimate(request: EstimateRequest | null) {
  // Debounced as text: a fresh object every render never settles.
  const currentKey = request ? JSON.stringify(request) : null;
  const settledKey = useDebounce(currentKey, 300);
  const settled = useMemo<EstimateRequest | null>(
    () => (settledKey ? JSON.parse(settledKey) : null),
    [settledKey],
  );
  const live = useRunEstimate(settled);
  const current =
    currentKey !== null && currentKey === settledKey && !live.isPlaceholderData;
  return {
    estimate: currentKey !== null ? live.data : undefined,
    planned: current ? (live.data?.planned_qty ?? null) : null,
    isFetching: live.isFetching,
    error: currentKey === null ? null : (live.error ?? null),
    refetch: () => {
      if (settled) void live.refetch();
    },
  };
}

/**
 * The ingredient side of the production form: one batch of the recipe to
 * start from, what the person changed, the method, and the estimate that
 * follows as they type.
 *
 * `output` names the product and the recipe the run is of, once the form has
 * them; nothing is asked of the server while the run is sized by its output
 * (`active` false), and what was typed is kept for switching back.
 */
export function useIngredientRun(
  output: { templateId: string; recipeId: string | null } | null,
  active: boolean,
  /** Where the lines start instead of one batch: an earlier batch made again. */
  reference: Reference = NO_REFERENCE,
) {
  const [typed, setTyped] = useState<Record<string, Typed>>({});
  const [chosenMethod, setMethod] = useState<EstimateMethod | null>(null);
  const templateId = output?.templateId ?? null;
  const recipeId = output?.recipeId ?? null;
  // Quantities and a method typed for one recipe say nothing about another.
  useEffect(() => {
    setTyped({});
    setMethod(null);
  }, [templateId, recipeId]);

  const asked = active ? templateId : null;
  const start = useRunEstimate(
    asked ? { output_template_id: asked, recipe_id: recipeId } : null,
  );
  const batch = asked ? start.data : undefined;
  const rows = rowsOf(batch?.ingredients ?? [], typed, reference);
  const method = chosenMethod ?? batch?.method ?? "WEIGHT";
  const stated = statedOf(rows, method);
  const live = useLiveEstimate(
    asked && batch && stated
      ? {
          output_template_id: asked,
          recipe_id: batch.recipe_id,
          method,
          ingredients: stated.ingredients,
        }
      : null,
  );

  return {
    rows,
    method,
    setMethod,
    setQty: (id: string, qty: string) =>
      setTyped((now) => ({ ...now, [id]: { ...now[id], qty } })),
    setUnit: (id: string, uomId: string) =>
      setTyped((now) => ({ ...now, [id]: { ...now[id], uomId } })),
    /** Fill a class with another product, or with its own again (null). */
    setProduct: (id: string, product: StandIn | null) =>
      setTyped((now) => ({ ...now, [id]: { ...now[id], product } })),
    /** Let a line typed by hand follow the base again. */
    follow: (id: string) =>
      setTyped((now) => {
        const rest = { ...now[id] };
        delete rest.qty;
        return { ...now, [id]: rest };
      }),
    /** The recipe answered with no ingredients to state. */
    isEmptyRecipe: batch !== undefined && rows.length === 0,
    recipeId: batch?.recipe_id ?? null,
    estimate: live.estimate,
    /** The estimated output, once it is of what the fields say. */
    planned: live.planned,
    /** What a run made from this form states, once it can be estimated. */
    input: live.planned === null ? null : stated,
    isComplete: stated !== null,
    isTouched: Object.keys(typed).length > 0,
    /** The recipe could not be read: there is nothing to state. */
    error: start.error ?? null,
    /** The quantities as typed were not estimated; the fields stay. */
    estimateError: live.error,
    // Both: a recipe changed while the form was open answers the estimate
    // with a refusal that only a fresh list of its ingredients resolves.
    retry: () => {
      void start.refetch();
      live.refetch();
    },
  };
}

export type IngredientRunForm = ReturnType<typeof useIngredientRun>;
