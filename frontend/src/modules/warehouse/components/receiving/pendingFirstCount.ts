import { readSessionJson, writeSessionJson } from "@/lib/localStorage";
import type { WmsReceiveCountTracking } from "@/modules/warehouse/api/documents_receiving";

/**
 * The count that opened a phone receipt, waiting for its session screen.
 *
 * The phone's line-by-line receiving creates the receipt only when the first
 * count is confirmed. The document page then opens the session, and this
 * carries that first count across the navigation so the session records it
 * once, through the same doors as any later count. Kept per tab and dropped
 * as soon as it is read; old entries expire so a count never lands on a
 * session somebody opens much later.
 */
export interface PendingFirstCount {
  /** The line's place in the receipt, in the order the sheet sent it. */
  lineIndex: number;
  quantity: number;
  code: string;
  reason?: string;
  replaceScans: boolean;
  /** Absent when the count said nothing about held goods. */
  heldQuantity?: number;
  tracking?: WmsReceiveCountTracking;
  /** The shelf confirmed before the count, when the profile asks for its label. */
  shelfCode?: string | null;
  shelfId?: string | null;
}

interface StoredFirstCount {
  action: PendingFirstCount;
  at: number;
}

const TTL_MS = 60 * 60 * 1000;

function keyOf(documentId: string): string {
  return `wms-receiving-first-count:${documentId}`;
}

export function rememberPendingFirstCount(
  documentId: string,
  action: PendingFirstCount,
): void {
  writeSessionJson(keyOf(documentId), { action, at: Date.now() });
}

export function takePendingFirstCount(
  documentId: string,
): PendingFirstCount | null {
  const key = keyOf(documentId);
  const stored = readSessionJson<StoredFirstCount | null>(key, null);
  writeSessionJson(key, null);
  if (
    !stored ||
    typeof stored !== "object" ||
    typeof stored.at !== "number" ||
    Date.now() - stored.at > TTL_MS
  ) {
    return null;
  }
  return stored.action;
}
