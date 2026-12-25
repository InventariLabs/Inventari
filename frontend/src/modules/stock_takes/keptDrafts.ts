import { readSessionJson, writeSessionJson } from "@/module-sdk";
import type { DraftReason } from "@/modules/stock_takes/hooks/useCountingDrafts";

/** What one row held that the server had not acknowledged. */
export interface KeptDraft {
  quantity?: string;
  note?: string;
  reason?: DraftReason;
}

/**
 * Unsaved counts, kept by the tab. A phone drops a page left in the
 * background without asking its reader anything, and loads it anew on return.
 */
const keyOf = (stockTakeId: string) => `stock-take-drafts:${stockTakeId}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isReason = (value: unknown): value is DraftReason =>
  isRecord(value) &&
  typeof value.code === "string" &&
  typeof value.note === "string";

/** Only what has the shape of a draft comes back from storage. */
export function readKeptDrafts(stockTakeId: string): [string, KeptDraft][] {
  const stored = readSessionJson<unknown>(keyOf(stockTakeId), null);
  if (!isRecord(stored)) return [];
  return Object.entries(stored).flatMap(([itemId, value]) => {
    if (!isRecord(value)) return [];
    const { quantity, note, reason } = value;
    const draft: KeptDraft = {};
    if (typeof quantity === "string") draft.quantity = quantity;
    if (typeof note === "string") draft.note = note;
    if (isReason(reason)) draft.reason = reason;
    return [[itemId, draft] as [string, KeptDraft]];
  });
}

export function keepDrafts(
  stockTakeId: string,
  drafts: Record<string, KeptDraft>,
): void {
  writeSessionJson(keyOf(stockTakeId), drafts);
}

export function dropKeptDrafts(stockTakeId: string): void {
  writeSessionJson(keyOf(stockTakeId), null);
}
