/**
 * Places in the journal, told apart.
 *
 * An entry records a place by the name it had then, and two places can share
 * one (`Shelf A` in two rooms). Where the place still goes by that name, the
 * entry is shown with its whole path; a place renamed or gone keeps the
 * recorded word, which is all that is known about the moment.
 */
import { snapshotIdentity } from "@/modules/settings/utils/auditChanges";
import type { AuditLogEntry } from "@/types/core";
import type { StorageLocationSummary } from "@/module-sdk";

const PLACE_ID_KEY = /(^|_)(location|parent)_id$/;
const PLACE_ROW_TYPE = "storage";

type Places = ReadonlyMap<string, StorageLocationSummary>;
type Visit = (id: string, name: string, key: string) => string;

/** A copy of *value* with each recorded place name passed through *visit*. */
function mapPlaces(value: unknown, visit: Visit): unknown {
  if (Array.isArray(value)) return value.map((item) => mapPlaces(item, visit));
  if (typeof value !== "object" || value === null) return value;
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(record)) {
    out[key] = mapPlaces(inner, visit);
  }
  for (const [key, id] of Object.entries(record)) {
    if (!PLACE_ID_KEY.test(key) || typeof id !== "string") continue;
    const nameKey = key.replace(/_id$/, "_name");
    const name = record[nameKey];
    if (typeof name === "string") out[nameKey] = visit(id, name, nameKey);
  }
  return out;
}

/** The ids of the places these entries name. */
export function placeIdsOf(rows: readonly AuditLogEntry[]): string[] {
  const ids: string[] = [];
  for (const row of rows) {
    if (row.target_type === PLACE_ROW_TYPE) ids.push(row.target_id);
    mapPlaces(row.snapshot, (id, name) => {
      ids.push(id);
      return name;
    });
  }
  return ids;
}

/** The path of the place *id*, while it is still called *name*. */
function pathOf(
  places: Places,
  id: string,
  name: string | null,
): string | null {
  const place = places.get(id);
  return place && place.name === name ? (place.full_path ?? null) : null;
}

/** The entry with every place it names written with its path. */
export function withPlacePaths(
  row: AuditLogEntry,
  places: Places,
): AuditLogEntry {
  if (!row.snapshot) return row;
  const snapshot = mapPlaces(
    row.snapshot,
    (id, name) => pathOf(places, id, name) ?? name,
  ) as AuditLogEntry["snapshot"];
  return { ...row, snapshot };
}

/** The path a row about a place is titled with, when it can be told. */
export function placeTitle(row: AuditLogEntry, places: Places): string | null {
  if (row.target_type !== PLACE_ROW_TYPE) return null;
  return pathOf(places, row.target_id, snapshotIdentity(row.snapshot));
}
