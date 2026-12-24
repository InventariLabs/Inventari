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

interface StoredScans {
  codes: string[];
  at: number;
}

const TTL_MS = 60 * 60 * 1000;

function keyOf(documentId: string): string {
  return `wms-receiving-first-count:${documentId}`;
}

function scansKeyOf(documentId: string): string {
  return `wms-receiving-first-scans:${documentId}`;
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
  return takeFresh<StoredFirstCount>(keyOf(documentId))?.action ?? null;
}

/**
 * A scan that opened a phone receipt, or was read while it was being made,
 * waiting for the session screen to send it — in the order they were read.
 */
export function rememberPendingScan(documentId: string, code: string): void {
  const key = scansKeyOf(documentId);
  const stored = readSessionJson<StoredScans | null>(key, null);
  writeSessionJson(key, {
    codes: [...(stored?.codes ?? []), code],
    at: Date.now(),
  });
}

export function takePendingScans(documentId: string): string[] {
  return takeFresh<StoredScans>(scansKeyOf(documentId))?.codes ?? [];
}

/** Where a tab keeps the counts set on the cards of a session, by line id. */
export function cardCountsKeyOf(sessionId: string): string {
  return `wms-receiving-counts:${sessionId}`;
}

/** Only finite numbers come back from storage: anything else is dropped. */
export function readCardCounts(sessionId: string): Record<string, number> {
  const stored = readSessionJson<unknown>(cardCountsKeyOf(sessionId), {});
  if (!stored || typeof stored !== "object") return {};
  return Object.fromEntries(
    Object.entries(stored).filter(
      ([, value]) => typeof value === "number" && Number.isFinite(value),
    ),
  ) as Record<string, number>;
}

function openedCountsKeyOf(documentId: string): string {
  return `wms-receiving-opened-counts:${documentId}`;
}

interface StoredOpenedCounts {
  counts: (number | null)[];
  at: number;
}

/** The counts set on the cards before the receipt was made, in the order the
 *  sheet sent its lines: the session gives those lines ids of its own. */
export function rememberOpenedCounts(
  documentId: string,
  counts: (number | null)[],
): void {
  writeSessionJson(openedCountsKeyOf(documentId), { counts, at: Date.now() });
}

/** Looks without taking, for a first render that may be thrown away. */
export function openedCounts(documentId: string): (number | null)[] {
  return (
    readFresh<StoredOpenedCounts>(openedCountsKeyOf(documentId))?.counts ?? []
  );
}

export function dropOpenedCounts(documentId: string): void {
  writeSessionJson(openedCountsKeyOf(documentId), null);
}

function cameraKeyOf(documentId: string): string {
  return `wms-receiving-camera:${documentId}`;
}

interface StoredCamera {
  lastCode: string;
  at: number;
}

/** The camera was open when its scan made the receipt: the session opens with
 *  it, knowing the code still held in front of it as the one already read. */
export function rememberPendingCamera(
  documentId: string,
  lastCode: string,
): void {
  writeSessionJson(cameraKeyOf(documentId), { lastCode, at: Date.now() });
}

/** Looks without taking, for a first render that may be thrown away. */
export function pendingCameraCode(documentId: string): string | null {
  return readFresh<StoredCamera>(cameraKeyOf(documentId))?.lastCode ?? null;
}

export function dropPendingCamera(documentId: string): void {
  writeSessionJson(cameraKeyOf(documentId), null);
}

/** Read once: what is taken, or too old to act on, is dropped. */
function takeFresh<T extends { at: number }>(key: string): T | null {
  const stored = readFresh<T>(key);
  writeSessionJson(key, null);
  return stored;
}

function readFresh<T extends { at: number }>(key: string): T | null {
  const stored = readSessionJson<T | null>(key, null);
  if (
    !stored ||
    typeof stored !== "object" ||
    typeof stored.at !== "number" ||
    Date.now() - stored.at > TTL_MS
  ) {
    return null;
  }
  return stored;
}
