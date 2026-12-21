import { useState, useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import i18n from "i18next";
import { extractApiError } from "@/lib/errors";
import { invalidation } from "@/lib/api/invalidation";
import { recipesApi } from "@/modules/recipes/api/recipes";
import type {
  PickingStartResponse,
  PickingScanResponse,
  PickingItem,
} from "@/modules/recipes/types/core";

/**
 * What a failed call says when the server sends no sentence of its own — a
 * 5xx, whose detail is for the logs. It is in the reader's language, so the
 * hook's English literals never reach a Polish reader's banner.
 */
const fallback = {
  start: () => i18n.t("recipes:picking.errors.start"),
  complete: () => i18n.t("recipes:picking.errors.complete"),
  cancel: () => i18n.t("recipes:picking.errors.cancel"),
  scan: () => i18n.t("recipes:picking.errors.scan"),
  pick: () => i18n.t("recipes:picking.errors.pick"),
  undo: () => i18n.t("recipes:picking.errors.undo"),
  refresh: () => i18n.t("recipes:picking.errors.refresh"),
};

type PickingState =
  | { phase: "idle" }
  | { phase: "active"; session: PickingStartResponse; items: PickingItem[] }
  | {
      phase: "disambiguation";
      session: PickingStartResponse;
      items: PickingItem[];
      scanResult: PickingScanResponse;
      /** The amount the cook gave, carried to the record they choose. */
      quantity?: string;
    }
  | {
      phase: "fefo_mismatch";
      session: PickingStartResponse;
      items: PickingItem[];
      scanResult: PickingScanResponse;
      quantity?: string;
    }
  | {
      phase: "opened_suggestion";
      session: PickingStartResponse;
      items: PickingItem[];
      scanResult: PickingScanResponse;
      quantity?: string;
    }
  /** `items` is the checklist as it stood when the session closed. */
  | { phase: "complete"; sessionId: string; items: PickingItem[] }
  /** `nothingTaken`: finishing found nothing off the shelf, so the server
   *  dropped the session instead of recording a cook. */
  | { phase: "cancelled"; nothingTaken?: boolean };

/** Scan outcomes that took nothing off the shelf. */
const REFUSALS = ["unit_mismatch", "not_in_recipe", "already_picked"] as const;

export type PickingRefusal = (typeof REFUSALS)[number];

function refusalOf(status: string): PickingRefusal | null {
  return REFUSALS.includes(status as PickingRefusal)
    ? (status as PickingRefusal)
    : null;
}

/** Applies a pick's answer to its row: what the session has collected so far,
 *  read against the requirement — which an amount the cook gave replaces. A
 *  take smaller than the requirement leaves the row partly picked, so the rest
 *  can come off another record; the stored status stays "picked" because stock
 *  did leave the shelf. */
function pickedIn(
  items: PickingItem[],
  result: PickingScanResponse,
  quantity?: string,
) {
  const ingredientId = result.ingredient_id;
  const remaining = result.ingredient_remaining_quantity;
  return items.map((item) => {
    if (item.ingredient_id !== ingredientId) return item;
    const consumed = Number(result.quantity_consumed ?? 0);
    const toPick =
      quantity === undefined
        ? item.quantity_to_pick
        : (item.quantity_picked ?? 0) + Number(quantity);
    const picked =
      remaining == null
        ? (item.quantity_picked ?? 0) + consumed
        : Math.max(0, toPick - Number(remaining));
    return {
      ...item,
      status: "picked" as const,
      quantity_to_pick: toPick,
      quantity_picked: picked,
    };
  });
}

/** Whether the take left part of the ingredient for another record. */
function isPartialPick(result: PickingScanResponse): boolean {
  return Number(result.ingredient_remaining_quantity ?? 0) > 0;
}

/** Where the sheet goes once the last ingredient is off the shelf: over if the
 * database closed the session, otherwise back to the checklist. */
function afterLastPick(
  closed: boolean,
  session: PickingStartResponse,
  items: PickingItem[],
): PickingState {
  return closed
    ? { phase: "complete", sessionId: session.picking_session_id, items }
    : { phase: "active", session, items };
}

/**
 * The sealed pick of an opened-pack suggestion, put back: it was taken when
 * the suggestion came up, so using the opened pack means returning it first,
 * or the scan of the opened one is refused as an ingredient already picked.
 * Answers the rows with that ingredient pending again.
 */
async function putSealedPickBack(
  recipeId: string,
  session: PickingStartResponse,
  state: Extract<PickingState, { phase: "opened_suggestion" }>,
): Promise<PickingItem[]> {
  const ingredientId = state.scanResult.ingredient_id;
  if (ingredientId) {
    await recipesApi.undoPick(
      recipeId,
      session.picking_session_id,
      ingredientId,
    );
  }
  return state.items.map((item) =>
    item.ingredient_id === ingredientId
      ? { ...item, status: "pending" as const, quantity_picked: 0 }
      : item,
  );
}

/**
 * The amount to take off the record chosen instead. Putting a sealed pick back
 * empties the whole line, so what the cook asked of the line is asked again,
 * not only the part the last tap added.
 */
function amountToRetake(state: PickingState): string | undefined {
  if (!("scanResult" in state) || state.quantity === undefined)
    return undefined;
  if (state.phase !== "opened_suggestion") return state.quantity;
  const line = state.items.find(
    (item) => item.ingredient_id === state.scanResult.ingredient_id,
  );
  return line ? String(line.quantity_to_pick) : state.quantity;
}

/** The session the sheet is holding, whatever phase it is shown in. */
function openSessionId(state: PickingState): string | null {
  if (
    state.phase === "idle" ||
    state.phase === "complete" ||
    state.phase === "cancelled"
  ) {
    return null;
  }
  return state.session.picking_session_id;
}

/** Puts a fresh reading of the session on the sheet, answering whether it
 * came. The picks already made are kept by the backend; only the rows still
 * open are resolved against stock again. */
async function readChecklist(
  recipeId: string,
  session: PickingStartResponse,
  show: (state: PickingState) => void,
  fail: (message: string) => void,
): Promise<boolean> {
  try {
    const fresh = await recipesApi.readPicking(
      recipeId,
      session.picking_session_id,
    );
    show({ phase: "active", session: fresh, items: fresh.items_to_pick });
    return true;
  } catch (e: unknown) {
    fail(extractApiError(e, fallback.refresh()));
    return false;
  }
}

export function usePickingSession(recipeId: string, mealPlanEntryId?: string) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<PickingState>({ phase: "idle" });
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What the server refused to take, per ingredient. The toast that carries
  // the same news lasts a few seconds; the checklist is read for as long as
  // the cooking takes, so the row has to keep saying it.
  const [refusals, setRefusals] = useState<Record<string, PickingRefusal>>({});

  /** Every pick, undo, cancel and session close writes the shelves, and the
   *  views that show them — an items list, an item card, the movement
   *  ledger, the quants and lots, the recipe's availability — sat under a
   *  five-minute staleTime with no refetch on focus: they kept the shelf
   *  from before the scan for as long as the reader stayed on them. */
  const invalidateStock = useCallback(() => {
    invalidation.picking(queryClient, recipeId);
  }, [queryClient, recipeId]);

  const markPicked = (ingredientId: string | null | undefined) => {
    if (!ingredientId) return;
    setRefusals((current) => {
      if (!(ingredientId in current)) return current;
      const { [ingredientId]: _taken, ...rest } = current;
      return rest;
    });
  };

  const noteRefusal = (
    ingredientId: string | null | undefined,
    status: string,
  ) => {
    const refusal = refusalOf(status);
    if (!ingredientId || !refusal) return;
    setRefusals((current) => ({ ...current, [ingredientId]: refusal }));
  };

  const startSession = useCallback(
    async (servings: number): Promise<PickingStartResponse | null> => {
      setIsLoading(true);
      setError(null);
      try {
        const session = await recipesApi.startPicking(
          recipeId,
          servings,
          mealPlanEntryId,
        );
        setRefusals({});
        setState({ phase: "active", session, items: session.items_to_pick });
        invalidation.pickingSession(queryClient, recipeId);
        // Handed back to the caller because a resumed session is not the one
        // the reader asked for: it carries its own servings and its own
        // half-finished checklist, and the sheet has to say so.
        return session;
      } catch (e: unknown) {
        setError(extractApiError(e, fallback.start()));
        return null;
      } finally {
        setIsLoading(false);
      }
    },
    [recipeId, mealPlanEntryId, queryClient],
  );

  // Ending a session is the backend's business, not the sheet's own state alone.
  // On the last ingredient the session is closed here first, so the card says
  // "Completed ✓" only once the session is closed in the database, and the next
  // "Get ingredients" does not put every ingredient back on the shelf. Whatever
  // resolves the
  // last ingredient calls this first, and reports the session done only when
  // the database took it: a refusal leaves the session open on the sheet, with
  // the error above the checklist, so the reader can finish it again.
  const finishInDatabase = useCallback(
    async (sessionId: string): Promise<boolean> => {
      try {
        await recipesApi.completePicking(recipeId, sessionId);
        // The close is what writes the session into the recipe's cooking
        // history, so the views refresh after it, not on the scan before it:
        // a history panel refetched then still read "no sessions yet".
        invalidateStock();
        return true;
      } catch (e: unknown) {
        setError(extractApiError(e, fallback.complete()));
        return false;
      }
    },
    [recipeId, invalidateStock],
  );

  const showChecklist = useCallback(
    (session: PickingStartResponse) =>
      readChecklist(recipeId, session, setState, setError),
    [recipeId],
  );

  const scan = useCallback(
    async (data: {
      barcode?: string;
      item_id?: string;
      from_checklist?: boolean;
      quantity?: string;
    }) => {
      if (state.phase !== "active") return;
      const { session, items } = state;
      setIsLoading(true);
      setError(null);
      try {
        const result = await recipesApi.scanPicking(
          recipeId,
          session.picking_session_id,
          data,
        );
        // Only a pick moved the shelf; a refusal, a disambiguation answer
        // and a FEFO mismatch left it where it was, and refreshing every
        // stock view over them would buy nothing.
        if (result.status === "picked") invalidateStock();

        if (result.status === "disambiguation_required") {
          setState({
            phase: "disambiguation",
            session,
            items,
            scanResult: result,
            quantity: data.quantity,
          });
        } else if (result.status === "fefo_mismatch") {
          setState({
            phase: "fefo_mismatch",
            session,
            items,
            scanResult: result,
            quantity: data.quantity,
          });
        } else if (result.status === "picked" && result.opened_suggestion) {
          // Mark item as picked in local state before showing opened suggestion
          setState({
            phase: "opened_suggestion",
            session,
            items: pickedIn(items, result, data.quantity),
            scanResult: result,
            quantity: data.quantity,
          });
        } else if (result.status === "picked" && result.session_complete) {
          markPicked(result.ingredient_id);
          // The last ingredient is off the shelf either way; whether the
          // session is over depends on the database having closed it.
          const closed = await finishInDatabase(session.picking_session_id);
          setState(
            afterLastPick(
              closed,
              session,
              pickedIn(items, result, data.quantity),
            ),
          );
        } else if (result.status === "picked") {
          markPicked(result.ingredient_id);
          setState({
            phase: "active",
            session,
            items: pickedIn(items, result, data.quantity),
          });
          // The record just emptied is not the one to tap next: read the
          // sheet again so the row points at the record holding the rest.
          if (isPartialPick(result)) await showChecklist(session);
        } else {
          // The request succeeded and the pick did not. The row is ticked off only
          // for a pick the answer confirms, so a refused scan never reads as done
          // and the count does not go up for stock still on the shelf.
          noteRefusal(result.ingredient_id, result.status);
          setState({ phase: "active", session, items });
          if (result.status === "not_in_stock") await showChecklist(session);
        }
        return result;
      } catch (e: unknown) {
        // A tap on a row and a scanned label send the same request; the
        // reader who tapped scanned nothing.
        const failed = data.from_checklist ? fallback.pick : fallback.scan;
        setError(extractApiError(e, failed()));
      } finally {
        setIsLoading(false);
      }
    },
    [state, recipeId, finishInDatabase, showChecklist, invalidateStock],
  );

  const resolveDisambiguation = useCallback(
    async (itemId: string) => {
      // Only the three phases that show an overlay carry a scan result.
      if (!("scanResult" in state)) return;
      const { session } = state;
      let items = state.items;
      const quantity = amountToRetake(state);
      if (state.phase === "opened_suggestion") {
        try {
          items = await putSealedPickBack(recipeId, session, state);
        } catch (e: unknown) {
          setError(extractApiError(e, fallback.undo()));
          return;
        }
        invalidateStock();
      }
      setState({ phase: "active", session, items });
      const result = await recipesApi.scanPicking(
        recipeId,
        session.picking_session_id,
        { item_id: itemId, quantity },
      );
      if (result.status === "picked") invalidateStock();
      if (result.status === "picked" && result.session_complete) {
        markPicked(result.ingredient_id);
        const closed = await finishInDatabase(session.picking_session_id);
        setState(
          afterLastPick(closed, session, pickedIn(items, result, quantity)),
        );
      } else if (result.status === "picked" && result.opened_suggestion) {
        markPicked(result.ingredient_id);
        setState({
          phase: "opened_suggestion",
          session,
          items: pickedIn(items, result, quantity),
          scanResult: result,
          quantity,
        });
      } else if (result.status === "picked") {
        markPicked(result.ingredient_id);
        setState({
          phase: "active",
          session,
          items: pickedIn(items, result, quantity),
        });
        if (isPartialPick(result)) await showChecklist(session);
      } else {
        // Picking the candidate the reader chose can still be refused — the
        // unit bridge is checked after the item is known, not before.
        noteRefusal(result.ingredient_id, result.status);
        setState({ phase: "active", session, items });
        if (result.status === "not_in_stock") await showChecklist(session);
      }
      return result;
    },
    [state, recipeId, finishInDatabase, showChecklist, invalidateStock],
  );

  const dismissOpenedSuggestion = useCallback(async () => {
    if (state.phase !== "opened_suggestion") return;
    const { session, items } = state;
    if (state.scanResult.session_complete) {
      // A refused close keeps the suggestion where it is; dismissing it again
      // is the retry.
      if (await finishInDatabase(session.picking_session_id)) {
        setState({
          phase: "complete",
          sessionId: session.picking_session_id,
          items,
        });
      }
    } else {
      setState({ phase: "active", session, items });
      if (isPartialPick(state.scanResult)) await showChecklist(session);
    }
  }, [state, finishInDatabase, showChecklist]);

  const dismissFefoMismatch = useCallback(() => {
    if (state.phase !== "fefo_mismatch") return;
    const { session, items } = state;
    setState({ phase: "active", session, items });
  }, [state]);

  const undoPick = useCallback(
    async (ingredientId: string) => {
      const sessionId =
        state.phase === "active" ? state.session.picking_session_id : null;
      if (!sessionId) return;
      const { session, items } = state as Extract<
        typeof state,
        { phase: "active" }
      >;
      setIsLoading(true);
      try {
        const result = await recipesApi.undoPick(
          recipeId,
          sessionId,
          ingredientId,
        );
        // The stock went back on the shelf, so the views showing it move.
        invalidateStock();
        const updated = items.map((item) =>
          item.ingredient_id === result.ingredient_id
            ? { ...item, status: "pending" as const, quantity_picked: 0 }
            : item,
        );
        setState({ phase: "active", session, items: updated });
        // A partial take moves the row to the next record; putting the take
        // back changes which record the shelf recommends first. Read the
        // checklist again so the row names the shelf it will reach for, not
        // the one it pointed at while the take was short.
        await showChecklist(session);
        return result;
      } catch (e: unknown) {
        setError(extractApiError(e, fallback.undo()));
      } finally {
        setIsLoading(false);
      }
    },
    [state, recipeId, invalidateStock, showChecklist],
  );

  // Both answer whether the database took the request: the caller reports
  // "complete" or "cancelled" only on true, so a refusal leaves the session on
  // the sheet with its error instead of closing over it.
  const completeSession = useCallback(async (): Promise<boolean> => {
    if (state.phase !== "active") return false;
    setIsLoading(true);
    try {
      const { status } = await recipesApi.completePicking(
        recipeId,
        state.session.picking_session_id,
      );
      invalidateStock();
      setState(
        status === "cancelled"
          ? { phase: "cancelled", nothingTaken: true }
          : {
              phase: "complete",
              sessionId: state.session.picking_session_id,
              items: state.items,
            },
      );
      return true;
    } catch (e: unknown) {
      setError(extractApiError(e, fallback.complete()));
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [state, recipeId, invalidateStock]);

  const cancelSession = useCallback(async (): Promise<boolean> => {
    const sessionId = openSessionId(state);
    if (!sessionId) return false;
    setIsLoading(true);
    try {
      await recipesApi.cancelPicking(recipeId, sessionId);
      // Cancel puts back every pick the session took — the shelves moved.
      invalidateStock();
      setState({ phase: "cancelled" });
      return true;
    } catch (e: unknown) {
      setError(extractApiError(e, fallback.cancel()));
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [state, recipeId, invalidateStock]);

  /** Re-read the session after linking an ingredient at the shelf. */
  const refreshSession = useCallback(async () => {
    if (state.phase !== "active") return;
    // Linking the ingredient is the way out of `unit_mismatch` and
    // `not_in_recipe`, so the fresh reading replaces the trace as well.
    if (await showChecklist(state.session)) setRefusals({});
  }, [state, showChecklist]);

  const reset = useCallback(() => {
    setState({ phase: "idle" });
    setError(null);
    setRefusals({});
  }, []);

  return {
    state,
    isLoading,
    error,
    refusals,
    startSession,
    scan,
    resolveDisambiguation,
    undoPick,
    dismissFefoMismatch,
    dismissOpenedSuggestion,
    completeSession,
    cancelSession,
    refreshSession,
    reset,
  };
}
