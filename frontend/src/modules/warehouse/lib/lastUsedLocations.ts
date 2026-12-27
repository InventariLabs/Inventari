import { readJson, writeJson } from "@/lib/localStorage";

/** Last used source and target per document type, to prefill a new form. Only a
 * convenience: the caller ignores unknown or deleted ids. */

const STORAGE_KEY = "warehouse:lastUsedLocations";

interface LastUsedEntry {
  source?: string;
  target?: string;
}

type LastUsedMap = Partial<Record<string, LastUsedEntry>>;

export function readLastUsedLocations(): LastUsedMap {
  // `readJson` falls back for a missing, corrupted or unavailable key; the
  // shape still needs checking.
  const stored = readJson<unknown>(STORAGE_KEY, {});
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) {
    return {};
  }
  return stored as LastUsedMap;
}

export function rememberLastUsedLocations(
  docType: string,
  sourceLocationId: string,
  targetLocationId: string,
): void {
  if (!sourceLocationId && !targetLocationId) return;
  const map = readLastUsedLocations();
  map[docType] = {
    ...(sourceLocationId ? { source: sourceLocationId } : {}),
    ...(targetLocationId ? { target: targetLocationId } : {}),
  };
  // A failed write only loses a prefill.
  writeJson(STORAGE_KEY, map);
}
