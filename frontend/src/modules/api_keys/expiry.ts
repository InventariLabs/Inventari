import type { ApiKey } from "./types";

/**
 * Whether a key has stopped authenticating. Compared as an instant, as the server does
 * (`now > expires_at`): the shared `isExpired` in `@/utils/helpers` rounds to the day
 * and would call a key that lapsed three hours ago live until tomorrow.
 */
export function isKeyExpired(
  expiresAt: string | null,
  now: number = Date.now(),
): boolean {
  if (expiresAt === null) return false;
  const expires = new Date(expiresAt).getTime();
  return Number.isFinite(expires) && expires < now;
}

/** Live keys first, then expired, then revoked, each group in the order it arrived. */
export function liveKeysFirst(
  keys: ApiKey[],
  now: number = Date.now(),
): ApiKey[] {
  const usable = keys.filter((key) => key.is_active);
  const live = usable.filter((key) => !isKeyExpired(key.expires_at, now));
  const expired = usable.filter((key) => isKeyExpired(key.expires_at, now));
  const revoked = keys.filter((key) => !key.is_active);
  return [...live, ...expired, ...revoked];
}
