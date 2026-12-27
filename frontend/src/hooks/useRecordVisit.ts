import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { addRecentItem, RECENT_ITEMS_SCOPE } from "@/lib/recentItems";
import { useAuthStore } from "@/store/authStore";

/** The record a page shows, as "Recently visited" names it. */
export interface VisitedRecord {
  /** A second visit moves the record to the top instead of adding it again. */
  id: string;
  name: string;
  /** What tells this record from another of the same name — where it stands,
   * its date or serial number. Shown under the name. */
  detail?: string | null;
}

/**
 * Adds the shown record to the signed-in person's "Recently visited" (launcher
 * and command palette) under the page's address, once loaded; a rename updates
 * it. Only record pages people return to (product, asset, recipe).
 */
export function useRecordVisit(
  module: string,
  record: VisitedRecord | null | undefined,
): void {
  const userId = useAuthStore((s) => s.user?.id);
  const { pathname } = useLocation();
  const id = record?.id;
  const title = record?.name;
  const detail = record?.detail || undefined;
  useEffect(() => {
    if (userId == null || !id || !title) return;
    addRecentItem(
      { id, title, detail, module, path: pathname, timestamp: Date.now() },
      String(userId),
      RECENT_ITEMS_SCOPE,
    );
  }, [userId, id, title, detail, module, pathname]);
}
