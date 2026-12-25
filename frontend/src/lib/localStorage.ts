/**
 * Safe JSON access to `localStorage`.
 *
 * Reading returns the fallback on any failure: a missing key, a corrupted
 * value, storage that is not available. Writing fails silently (quota exceeded,
 * or Safari's private mode, where writes throw), because nothing here is worth
 * interrupting the user for.
 *
 * `T` is a claim, not a check: a caller that depends on the shape validates
 * what it gets back (see `useTileOrder`).
 */

export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Best effort: quota exceeded or storage unavailable.
  }
}

export function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Best effort, as in writeJson.
  }
}

/**
 * The same pair over `sessionStorage`, for a choice that belongs to one tab and
 * goes when the tab closes.
 */

export function readSessionJson<T>(key: string, fallback: T): T {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeSessionJson(key: string, value: unknown): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Best effort, as in writeJson.
  }
}
