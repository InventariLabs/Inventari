/**
 * Places in the journal, told apart.
 *
 * An entry records a place by the name it had then, and two places can share
 * one (`Shelf A` in two rooms). Where the place still goes by that name, the
 * entry is shown with its whole path; a place renamed or gone keeps the
 * recorded word, which is all that is known about the moment. An entry that
 * recorded only the place's id is shown with the name the place has now.
 */
import type { TFunction } from "i18next";
import { snapshotIdentity } from "@/modules/settings/utils/auditChanges";
import {
  isVirtualUsage,
  virtualUsageLabel,
} from "@/modules/shared/lib/storageUsage";
import type { AuditLogEntry } from "@/types/core";
import type { StorageLocationSummary } from "@/module-sdk";

const PLACE_ID_KEY = /(^|_)(location|parent)_id$/;
/** A parent may be a category or a package as well, so it is not looked up. */
const SURELY_PLACE_ID_KEY = /(^|_)location_id$/;
const PLACE_ROW_TYPE = "storage";

type Places = ReadonlyMap<string, StorageLocationSummary>;
type Visit = (id: string, name: string | null) => string | null;

/**
 * A copy of *value* with each place's name as *visit* reads it; the name is
 * null where the entry holds the id alone.
 */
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
    if (typeof name === "string") {
      out[nameKey] = visit(id, name);
    } else if (SURELY_PLACE_ID_KEY.test(key)) {
      const known = visit(id, null);
      if (known !== null) out[nameKey] = known;
    }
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

/**
 * How a place an entry names reads now.
 *
 * A system place (where used-up or lost stock is filed) is named by nobody,
 * so it reads by the word the product screens put on it, in the reader's
 * language, rather than by the name the row was seeded with.
 */
function readingOf(
  places: Places,
  id: string,
  name: string | null,
  t: TFunction,
): string | null {
  const place = places.get(id);
  if (place?.usage && isVirtualUsage(place.usage)) {
    return virtualUsageLabel(t, place.usage);
  }
  return (
    pathOf(places, id, name ?? place?.name ?? null) ??
    name ??
    place?.name ??
    null
  );
}

/** The entry with every place it names written as the reader knows it. */
export function withReadablePlaces(
  row: AuditLogEntry,
  places: Places,
  t: TFunction,
): AuditLogEntry {
  if (!row.snapshot) return row;
  const snapshot = mapPlaces(row.snapshot, (id, name) =>
    readingOf(places, id, name, t),
  ) as AuditLogEntry["snapshot"];
  return { ...row, snapshot };
}

/** The path a row about a place is titled with, when it can be told. */
export function placeTitle(row: AuditLogEntry, places: Places): string | null {
  if (row.target_type !== PLACE_ROW_TYPE) return null;
  return pathOf(places, row.target_id, snapshotIdentity(row.snapshot));
}
