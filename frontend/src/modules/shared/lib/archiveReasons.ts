/**
 * The i18n key for the badge an archived record wears, from the dictionary the
 * delete dialog uses (`items:deletionReasons`). Shared by the items and the
 * equipment archive.
 *
 * `deletion_reason` is stored lowercase (older rows UPPERCASE) while the locale
 * keys are UPPERCASE. The key is composed, so the i18n key check cannot see it:
 * a reason the backend writes but the locales miss shows as a raw key. The
 * archive screens' tests enumerate every value.
 */
export const archivedReasonBadgeKey = (reason: string): string =>
  `items:deletionReasons.${reason.toUpperCase()}`;

/**
 * An archived record's reason in words: the catalogue's when it has one, else
 * the stored value (never the composed key), and "Unknown" when no reason was
 * stored.
 */
export const archivedReasonLabel = (
  t: (key: string, options?: { defaultValue?: string }) => string,
  reason: string | null | undefined,
): string =>
  reason
    ? t(archivedReasonBadgeKey(reason), { defaultValue: reason })
    : t("common:unknown");
