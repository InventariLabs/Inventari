export { downloadBlob } from "@/utils/downloadBlob";

/**
 * How many days from today until the day this value names; `null` when it
 * names no day.
 *
 * An expiry is a day printed on a carton, not an instant, so the calendar day
 * is read off the front of the string and compared as local midnights.
 * `new Date("2026-09-01")` is midnight UTC, and the reader's offset would leak
 * into the count.
 */
export const daysUntil = (value: string): number | null => {
  const named = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!named) return null;
  const [, year, month, day] = named;
  const expiry = new Date(Number(year), Number(month) - 1, Number(day));
  if (Number.isNaN(expiry.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  // Rounded, not ceiled: the clocks change twice a year and one of those
  // days is 23 hours long.
  return Math.round(
    (expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
  );
};

/** Within the next 7 days, today and the seventh day included. */
export const isExpiringSoon = (
  expiryDate: string | null | undefined,
): boolean => {
  if (!expiryDate) return false;
  const days = daysUntil(expiryDate);
  return days !== null && days <= 7 && days >= 0;
};

/** Before today: a date of today is not expired yet. */
export const isExpired = (expiryDate: string | null | undefined): boolean => {
  if (!expiryDate) return false;
  const days = daysUntil(expiryDate);
  return days !== null && days < 0;
};

/**
 * The state an expiry date is in. Item rows and cards colour the badge from it
 * and expose it as `data-expiry-state`, so a test need not read colour classes
 * or a formatted date.
 */
export type ExpiryState = "expired" | "expiring" | "ok";

export const getExpiryState = (
  expiryDate: string | null | undefined,
): ExpiryState => {
  if (isExpired(expiryDate)) return "expired";
  if (isExpiringSoon(expiryDate)) return "expiring";
  return "ok";
};

interface LocationPathOptions {
  name: string;
  shelfLocation?: string | null;
  separator?: string;
  maxParts?: number;
}

const buildLocationPath = (options: LocationPathOptions): string => {
  const { name, shelfLocation, separator = LOCATION_PATH_SEPARATOR } = options;

  if (shelfLocation) {
    return `${name}${separator}${shelfLocation}`;
  }

  return name;
};

/**
 * The one separator a location path is written with. The backend composes
 * `full_path` with it (`core/location_path.py`), so a screen joining segments
 * itself must use the same one. Not an arrow: "→" says where a document's goods
 * went.
 */
export const LOCATION_PATH_SEPARATOR = " › ";

/**
 * The path to show under a location's own name, or nothing: a root location's
 * path is its own name, and would only repeat it.
 */
export const locationPathBelowName = (storage: {
  name: string;
  full_path?: string | null;
}): string | undefined =>
  storage.full_path && storage.full_path !== storage.name
    ? storage.full_path
    : undefined;

/**
 * A location path cut into the place itself and the road to it. The leaf tells
 * two shelves apart, so a cell too narrow for the whole path prints it first
 * and lets only the road be cut short.
 */
export const splitLocationPath = (
  path: string,
): { leaf: string; parents: string | null } => {
  const cut = path.lastIndexOf(LOCATION_PATH_SEPARATOR);
  if (cut === -1) return { leaf: path, parents: null };
  return {
    leaf: path.slice(cut + LOCATION_PATH_SEPARATOR.length),
    parents: path.slice(0, cut),
  };
};

/** The shape any storage-like record must have to sit on a path. */
export interface LocationPathNode {
  id?: string;
  name: string;
  parent_id?: string | null;
  full_path?: string | null;
}

/**
 * Walk a node's ancestors and join them into a path, for a record without the
 * backend's `full_path`: a leaf name alone is ambiguous. Cycle-guarded, because
 * legacy rows can point at each other.
 */
const buildAncestorPath = (
  storage: LocationPathNode,
  allStorages: readonly LocationPathNode[],
  separator: string,
): string => {
  const byId = new Map(
    allStorages.filter((s) => s.id).map((s) => [s.id as string, s]),
  );
  const parts = [storage.name];
  const seen = new Set<string>(storage.id ? [storage.id] : []);
  let parentId = storage.parent_id;

  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) break;
    parts.unshift(parent.name);
    parentId = parent.parent_id;
  }

  return parts.join(separator);
};

/**
 * The full path of a location, with an optional shelf at its end: the backend's
 * `full_path`, else one walked through `parent_id` in `allStorages`, else the
 * bare name.
 */
export const getStorageLocationPath = (
  storage: LocationPathNode | null | undefined,
  shelfLocation?: string | null,
  options?: { separator?: string; maxParts?: number },
  allStorages?: readonly LocationPathNode[],
): string => {
  if (!storage) return "";

  const separator = options?.separator ?? LOCATION_PATH_SEPARATOR;

  if (storage.full_path) {
    return shelfLocation
      ? `${storage.full_path}${separator}${shelfLocation}`
      : storage.full_path;
  }

  if (allStorages?.length && storage.parent_id) {
    const path = buildAncestorPath(storage, allStorages, separator);
    return shelfLocation ? `${path}${separator}${shelfLocation}` : path;
  }

  return buildLocationPath({
    name: storage.name,
    shelfLocation,
    ...options,
  });
};

// Re-exported because many call sites import the date formatters from here.
export {
  formatDate,
  formatDateMedium,
  formatDateRange,
  formatDateTime,
  formatDateTimePrecise,
  formatMonthName,
  formatTime,
} from "@/utils/formatters";
