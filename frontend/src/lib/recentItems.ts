/**
 * The recently visited records, across modules: the last 20, in localStorage,
 * per user.
 *
 * Never store sensitive data here: titles are item names only. `authStore`
 * clears the list on logout and on a session that ends without one, so a shared
 * device does not hand the next person a list of the previous one's records.
 */

import { readJson, removeKey, writeJson } from "@/lib/localStorage";

export interface RecentItem {
  id: string;
  /** Display name (item name, asset name, recipe title, etc.). */
  title: string;
  /** What tells this record from another of the same name. Optional. */
  detail?: string;
  /** Source module, e.g. 'inventory' | 'equipment' | 'recipes'. */
  module: string;
  /** Full route to navigate to, e.g. '/inventory/items/abc-123'. */
  path: string;
  /** Lucide icon name (string) for display. Optional. */
  icon?: string;
  /** Timestamp when the item was visited (Date.now()). */
  timestamp: number;
}

const MAX_RECENT_ITEMS = 20;

/**
 * The organization segment of the key, the same for every reader and writer:
 * the user record carries no organization id.
 */
export const RECENT_ITEMS_SCOPE = "default";

function storageKey(userId: string, orgId: string): string {
  return `inventari:recent:${userId}:${orgId}`;
}

/** Records a visit: newest first, one entry per `id`. */
export function addRecentItem(
  item: RecentItem,
  userId: string,
  orgId: string,
): void {
  const key = storageKey(userId, orgId);
  const existing = getRecentItems(userId, orgId);

  const filtered = existing.filter((r) => r.id !== item.id);

  const updated = [{ ...item, timestamp: Date.now() }, ...filtered].slice(
    0,
    MAX_RECENT_ITEMS,
  );

  writeJson(key, updated);
}

/** The visited records of this user, newest first. */
export function getRecentItems(userId: string, orgId: string): RecentItem[] {
  const parsed = readJson<unknown>(storageKey(userId, orgId), []);
  return Array.isArray(parsed) ? (parsed as RecentItem[]) : [];
}

/** Clears the user's list for every organization segment. */
export function clearRecentItems(userId: string): void {
  const prefix = `inventari:recent:${userId}:`;
  const keysToRemove: string[] = [];

  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach(removeKey);
  } catch {
    // localStorage unavailable — fail silently
  }
}
