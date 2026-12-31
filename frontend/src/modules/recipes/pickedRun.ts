import { readJson, writeJson } from "@/module-sdk";
import type { PickingItem } from "./types/core";

/**
 * The run a recipe was picked in, waiting for its cook. The server drops the
 * substitute choices when it closes the run, so what stood in for what is kept
 * here, with the run the dinner's entry is to name: a page read again between
 * the shelf and the stove shows what was taken, and does not take it twice.
 *
 * Kept per device, not per person: whoever cooks at this screen uses what left
 * the shelf.
 */
export interface PickedRun {
  sessionId: string;
  /** The product taken in a line's place, by ingredient id. */
  substitutes: Record<string, string>;
}

/**
 * Long enough to pick in the morning and cook in the evening, short enough that
 * yesterday's run does not answer for today's dinner.
 */
const TTL_MS = 16 * 60 * 60 * 1000;

const keyOf = (recipeId: string) => `recipes:picked-run:${recipeId}`;

export function rememberPickedRun(
  recipeId: string,
  sessionId: string,
  items: PickingItem[],
): void {
  const substitutes = Object.fromEntries(
    items.flatMap((item) =>
      item.substitute_name ? [[item.ingredient_id, item.substitute_name]] : [],
    ),
  );
  writeJson(keyOf(recipeId), { sessionId, substitutes, at: Date.now() });
}

export function readPickedRun(recipeId: string): PickedRun | undefined {
  const stored = readJson<Partial<PickedRun & { at: number }> | null>(
    keyOf(recipeId),
    null,
  );
  if (
    typeof stored?.sessionId !== "string" ||
    typeof stored.at !== "number" ||
    Date.now() - stored.at > TTL_MS
  ) {
    return undefined;
  }
  const substitutes = Object.entries(stored.substitutes ?? {}).filter(
    ([, name]) => typeof name === "string",
  );
  return {
    sessionId: stored.sessionId,
    substitutes: Object.fromEntries(substitutes),
  };
}

/** Forgets the recipe's run; given a *sessionId*, only when it is that one. */
export function forgetPickedRun(recipeId: string, sessionId?: string): void {
  if (sessionId && readPickedRun(recipeId)?.sessionId !== sessionId) return;
  writeJson(keyOf(recipeId), null);
}
