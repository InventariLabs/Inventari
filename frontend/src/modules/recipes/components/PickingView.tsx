import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { usePickingSession } from "../hooks/usePickingSession";
import type {
  PickingItem,
  PickingScanResponse,
  RecipeIngredient,
} from "@/modules/recipes/types/core";
import { toast } from "sonner";
import {
  findCleanServings,
  isPickingItemPartial,
  COUNTABLE_UOMS,
} from "../utils";
import PickingIdlePhase from "./PickingIdlePhase";
import PickingActivePhase from "./PickingActivePhase";
import PickingSummary from "./PickingSummary";
import { formatQuantityValue, toAmount } from "@/utils/formatters";
import { unitLabel } from "@/lib/i18nHelpers";

/** What a finished pick says: that everything was collected only when it
 *  was, and otherwise how much of the list. */
function finishedMessage(t: TFunction, items: PickingItem[]): string {
  const wanted = items.filter((item) => item.status !== "skipped");
  const taken = wanted.filter(
    (item) => item.status === "picked" && !isPickingItemPartial(item),
  );
  return taken.length < wanted.length
    ? t("picking.session_complete_partial", {
        picked: taken.length,
        count: wanted.length,
      })
    : t("picking.session_complete");
}

interface Props {
  recipeId: string;
  recipeName: string;
  defaultServings?: number;
  /** The meal-plan card Cook Now was pressed on. */
  mealPlanEntryId?: string;
  baseServings?: number;
  ingredients?: RecipeIngredient[];
  onClose: (completed?: boolean, sessionId?: string) => void;
}

export default function PickingView({
  recipeId,
  recipeName,
  defaultServings = 1,
  mealPlanEntryId,
  baseServings,
  ingredients: recipeIngredients,
  onClose,
}: Props) {
  const { t } = useTranslation(["recipes", "common"]);
  const [servings, setServings] = useState(defaultServings);

  const {
    state,
    isLoading,
    error,
    refusals,
    startSession,
    scan,
    resolveDisambiguation,
    undoPick,
    dismissOpenedSuggestion,
    completeSession,
    cancelSession,
    refreshSession,
    reset,
  } = usePickingSession(recipeId, mealPlanEntryId);

  const cleanServingsHint = useMemo(() => {
    if (!recipeIngredients || !baseServings) return null;
    const clean = findCleanServings(baseServings, recipeIngredients, servings);
    if (clean.length === 0) return null;
    const countable = recipeIngredients.filter(
      (i) =>
        COUNTABLE_UOMS.has((i.uom_symbol ?? "").toLowerCase()) &&
        (toAmount(i.quantity) ?? 0) > 0,
    );
    const fractional = countable.filter((ing) => {
      const qty = ((toAmount(ing.quantity) ?? 0) * servings) / baseServings;
      return Math.abs(qty - Math.round(qty)) > 0.001;
    });
    if (!fractional.length) return null;
    const nearby = clean.filter((s) => Math.abs(s - servings) <= 4).slice(0, 3);
    if (nearby.length === 0) return null;
    const names = fractional
      .map((ing) => ing.name.trim())
      .filter(Boolean)
      .join(", ");
    const hint = t("picking.clean_servings_hint", {
      counts: nearby.join(", "),
    });
    // A count alone does not say what the whole quantities belong to.
    return names
      ? `${hint} ${t("picking.clean_servings_hint_names", { names })}`
      : hint;
  }, [servings, baseServings, recipeIngredients, t]);

  // The amount is written the reader's way and without the column's
  // padding; the unit is appended only when the line records one.
  const measured = (quantity: number, uom: string | null) => {
    const amount = formatQuantityValue(quantity);
    return uom ? `${amount} ${uom}` : amount;
  };

  const notifyScanResult = (result: PickingScanResponse | null | undefined) => {
    if (!result) return;
    if (result.status === "picked") {
      toast.success(
        t("picking.scan_result.picked", {
          // A decimal string from the API ("200.000"), written the reader's way.
          quantity: formatQuantityValue(result.quantity_consumed),
          uom: unitLabel(t, result.uom_symbol),
          ingredient: result.ingredient_name ?? "",
        }),
      );
    } else if (result.status === "unit_mismatch" && result.unit_mismatch) {
      // Nothing left the shelf — say what the two readings were and what
      // would make them comparable, instead of a bare failure.
      toast.error(
        t("picking.scan_result.unit_mismatch", {
          ingredient: result.ingredient_name ?? "",
          required: measured(
            result.unit_mismatch.required_quantity,
            result.unit_mismatch.required_uom,
          ),
          available: measured(
            result.unit_mismatch.available_quantity,
            result.unit_mismatch.available_uom,
          ),
        }),
        { description: t("picking.scan_result.unit_mismatch_hint") },
      );
    } else if (result.status === "not_in_recipe") {
      toast.error(t("picking.scan_result.not_in_recipe"));
    } else if (result.status === "not_in_stock") {
      toast.error(t("picking.scan_result.not_in_stock"));
    } else if (result.status === "already_picked") {
      toast(t("picking.scan_result.already_picked"));
    }
  };

  // A session that was already open comes back instead of a new one, with the
  // servings it was started for. Saying nothing would leave the reader looking
  // at a checklist half ticked off for a number they did not choose.
  const handleStart = async () => {
    const session = await startSession(servings);
    if (session?.resumed) {
      setServings(session.servings);
      toast(t("picking.resumed", { count: session.servings }));
    }
  };

  const handleScan = async (barcode: string) => {
    notifyScanResult(await scan({ barcode }));
  };

  const handleTapIngredient = async (item: PickingItem) => {
    if (!item.recommended_item_id) return;
    notifyScanResult(
      await scan({ item_id: item.recommended_item_id, from_checklist: true }),
    );
  };

  const handleTakeAmount = async (item: PickingItem, quantity: string) => {
    if (!item.recommended_item_id) return;
    notifyScanResult(
      await scan({
        item_id: item.recommended_item_id,
        from_checklist: true,
        quantity,
      }),
    );
  };

  const handleUndoIngredient = async (item: PickingItem) => {
    const result = await undoPick(item.ingredient_id);
    if (result) {
      toast(t("picking.undo_success", { ingredient: result.ingredient_name }));
    }
  };

  // The sheet closes once, whichever path finishes the run: the explicit
  // buttons and the last ingredient both land on the complete phase, and the
  // effect below may answer it beside the handler that asked for the close.
  const closed = useRef(false);
  const finishSheet = useCallback(
    (
      completed: boolean,
      sessionId?: string,
      items: PickingItem[] = [],
      nothingTaken = false,
    ) => {
      if (closed.current) return;
      closed.current = true;
      if (completed) toast.success(finishedMessage(t, items));
      else if (nothingTaken) toast(t("picking.nothing_taken"));
      else toast(t("picking.cancelled"));
      reset();
      onClose(completed, sessionId);
    },
    [onClose, reset, t],
  );

  const handleCancel = async () => {
    // Nothing went back to the shelf until the server says so.
    if (!(await cancelSession())) return;
    finishSheet(false);
  };

  const handleClose = () => {
    // Closing the sheet is not a decision to put anything back: what was
    // picked stays on the session, and the next "Take from stock" resumes
    // it ("Picked up where you left off"), exactly as leaving via the
    // browser's back arrow always did. Putting things back is the named
    // Cancel button's job, and it says so with its toast.
    reset();
    onClose();
  };

  // A run that ends without being recorded has nothing to show: a cancel, or
  // a finish that found nothing off the shelf.
  useEffect(() => {
    if (state.phase === "cancelled") {
      finishSheet(false, undefined, [], state.nothingTaken);
    }
  }, [state, finishSheet]);

  if (state.phase === "idle") {
    return (
      <PickingIdlePhase
        recipeName={recipeName}
        servings={servings}
        onServingsChange={setServings}
        cleanServingsHint={cleanServingsHint}
        isLoading={isLoading}
        error={error}
        onStart={handleStart}
        // No arguments on purpose: the idle phase hands its button's click
        // event to this, and a caller reads the first argument as "completed".
        onClose={() => onClose()}
        t={t}
      />
    );
  }

  if (state.phase === "cancelled") return null;

  // A finished run, whether the finish button or the last ingredient closed
  // it: what left the shelf is shown before the caller moves on. The session id
  // goes back with the close, or the cook offers to take the same ingredients
  // a second time and the meal plan asks nothing afterwards.
  if (state.phase === "complete") {
    return (
      <PickingSummary
        recipeName={recipeName}
        items={state.items}
        onDone={() => finishSheet(true, state.sessionId, state.items)}
      />
    );
  }

  return (
    <PickingActivePhase
      phase={state.phase}
      session={state.session}
      items={state.items}
      refusals={refusals}
      scanResult={"scanResult" in state ? state.scanResult : undefined}
      recipeName={recipeName}
      servings={servings}
      isLoading={isLoading}
      error={error}
      onScan={handleScan}
      onTapIngredient={handleTapIngredient}
      onUndoIngredient={handleUndoIngredient}
      onTakeAmount={handleTakeAmount}
      recipeId={recipeId}
      onLinked={refreshSession}
      onComplete={completeSession}
      onCancel={handleCancel}
      onClose={handleClose}
      resolveDisambiguation={resolveDisambiguation}
      dismissOpenedSuggestion={dismissOpenedSuggestion}
    />
  );
}
