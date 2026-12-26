import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { extractApiError } from "@/lib/errors";
import { invalidation } from "@/lib/api/invalidation";
import { recipesApi } from "../api/recipes";
import { isPickingItemPartial } from "../utils";
import type { PickingItem, PickingScanResponse } from "../types/core";

/**
 * The dinner is cooked; the question is whether the shelf learns about it.
 *
 * This walks the SAME road "Take from stock" walks — start a picking session
 * for these servings, tick every ingredient the checklist can name off its
 * recommended item (the tap path, so the server's unit bridge and its
 * refusals decide, never a local guess), and where that record does not hold
 * the whole amount, off the next one the server recommends; then complete the
 * session. Nothing is marked taken that the server did not take: a row left
 * short comes back as an outcome the screen spells out.
 */

/** Why a row came back untaken — a code the screen renders, not a sentence. */
export type NotTakenReason =
  | "nothing_on_shelf"
  | "short"
  | "unit_mismatch"
  | "not_in_recipe"
  | "already_picked"
  | "refused";

export interface NotTakenRow {
  name: string;
  reason: NotTakenReason;
  /** What the row did get and what it still lacks, in the recipe's unit. */
  taken: number;
  missing: number;
  uom: string | null;
  /** The two readings behind a unit_mismatch, restated for the row. */
  detail?: {
    required: string;
    requiredUom: string | null;
    available: string;
    availableUom: string | null;
  };
}

export interface DeductionOutcome {
  sessionId: string;
  /** The ingredients taken in full. */
  taken: number;
  notTaken: NotTakenRow[];
  /** Whether anything left the shelf, a part of a row included. */
  movedStock: boolean;
}

export type DeductionResult =
  /** Every row answered, the session is complete, the run owns the shelf. */
  | { kind: "done"; outcome: DeductionOutcome }
  /** An unfinished session for this recipe already exists — the sheet owns
   * it. Starting under it would deduct someone else's half-read checklist,
   * so nothing is touched here. */
  | { kind: "blocked" }
  /** The road broke mid-walk. What already left the shelf stays taken on the
   * server; the screen says how far it got and offers the rest again. */
  | {
      kind: "failed";
      message: string;
      sessionId: string | null;
      taken: number;
      total: number;
    };

/** Why the shelf's answer left the row short, with the readings it gave. */
function refusalOf(
  result: PickingScanResponse,
): Pick<NotTakenRow, "reason" | "detail"> {
  if (result.status === "unit_mismatch" && result.unit_mismatch) {
    return {
      reason: "unit_mismatch",
      detail: {
        required: String(result.unit_mismatch.required_quantity),
        requiredUom: result.unit_mismatch.required_uom,
        available: String(result.unit_mismatch.available_quantity),
        availableUom: result.unit_mismatch.available_uom,
      },
    };
  }
  if (
    result.status === "not_in_recipe" ||
    result.status === "already_picked" ||
    result.status === "unit_mismatch"
  ) {
    return { reason: result.status };
  }
  return { reason: "refused" };
}

/**
 * Take what one row still needs, record after record, in the order the server
 * recommends them. Null when the row got everything.
 */
async function takeRow(
  recipeId: string,
  sessionId: string,
  row: PickingItem,
  onTaken: () => void,
): Promise<NotTakenRow | null> {
  let left = row.quantity_to_pick - (row.quantity_picked ?? 0);
  let refusal: Pick<NotTakenRow, "reason" | "detail"> | null = null;
  const tried = new Set<string>();
  let record = row.recommended_item_id;
  // A record still recommended after its pick has given all it can.
  while (record && !tried.has(record)) {
    tried.add(record);
    const result = await recipesApi.scanPicking(recipeId, sessionId, {
      item_id: record,
    });
    if (result.status === "picked") {
      onTaken();
      left = Number(result.ingredient_remaining_quantity ?? 0);
      if (left <= 0) return null;
    } else if (result.status !== "not_in_stock") {
      refusal = refusalOf(result);
      break;
    }
    // Emptied, by this pick or since the checklist was read: ask what is next.
    const sheet = await recipesApi.readPicking(recipeId, sessionId);
    record =
      sheet.items_to_pick.find((r) => r.ingredient_id === row.ingredient_id)
        ?.recommended_item_id ?? null;
  }
  const taken = Math.max(0, row.quantity_to_pick - left);
  return {
    name: row.name,
    taken,
    missing: left,
    uom: row.uom_symbol,
    ...(refusal ?? { reason: taken > 0 ? "short" : "nothing_on_shelf" }),
  };
}

export function useStockDeduction(recipeId: string) {
  const queryClient = useQueryClient();
  const [running, setRunning] = useState(false);

  /** The walk writes the shelves through the picking API, and the views
   *  that show them sit under a five-minute staleTime with no refetch on
   *  focus — without this an item list opened before the meal kept the
   *  stock from before it. */
  const invalidateStock = useCallback(() => {
    invalidation.picking(queryClient, recipeId);
  }, [queryClient, recipeId]);

  const deduct = useCallback(
    async (
      servings: number,
      failureFallback: string,
    ): Promise<DeductionResult> => {
      setRunning(true);
      let taken = 0;
      let movedStock = false;
      let total = 0;
      let sessionId: string | null = null;
      try {
        const session = await recipesApi.startPicking(recipeId, servings);
        // A handed-back session was opened for its own servings; if those are
        // not ours it is an older checklist, and finishing it from here would
        // deduct a meal somebody else is still picking. Our own retry (after
        // a mid-run failure) carries the same number, so it walks on.
        if (session.resumed && session.servings !== servings) {
          return { kind: "blocked" };
        }
        sessionId = session.picking_session_id;
        const rows = session.items_to_pick;
        total = rows.filter((r) => r.status !== "skipped").length;
        const notTaken: NotTakenRow[] = [];
        for (const row of rows) {
          if (row.status === "skipped") continue;
          if (row.status === "picked") {
            // A retry meets the rows the previous pass already took, whole
            // or in part.
            movedStock = true;
            if (!isPickingItemPartial(row)) {
              taken += 1;
              continue;
            }
          }
          const short = await takeRow(
            recipeId,
            session.picking_session_id,
            row,
            () => {
              movedStock = true;
            },
          );
          if (short) notTaken.push(short);
          else taken += 1;
        }
        await recipesApi.completePicking(recipeId, session.picking_session_id);
        invalidateStock();
        return {
          kind: "done",
          outcome: {
            sessionId: session.picking_session_id,
            taken,
            notTaken,
            movedStock,
          },
        };
      } catch (e: unknown) {
        // What already left the shelf stays taken on the server, so the
        // views behind the screen have to say so too.
        if (movedStock) invalidateStock();
        return {
          kind: "failed",
          message: extractApiError(e, failureFallback),
          sessionId,
          taken,
          total,
        };
      } finally {
        setRunning(false);
      }
    },
    [recipeId, invalidateStock],
  );

  return { running, deduct };
}
