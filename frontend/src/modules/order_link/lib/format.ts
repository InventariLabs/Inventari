/** How both of the module's trees print values; it imports neither SDK. */

export function formatMoney(
  amount: string,
  currency: string | null | undefined,
  locale: string,
  places = 2,
): string {
  const value = Number(amount);
  const plain = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: places,
  });
  if (!currency) return plain.format(value);
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      // Left to the currency for an amount: JPY has none, KWD three.
      ...(places > 2 ? { maximumFractionDigits: places } : {}),
    }).format(value);
  } catch {
    return `${plain.format(value)} ${currency}`;
  }
}

/** The price of one, as finely as it is kept. */
export function formatUnitMoney(
  amount: string,
  currency: string | null | undefined,
  locale: string,
): string {
  return formatMoney(amount, currency, locale, 6);
}

/** A calendar day (`YYYY-MM-DD`) with its weekday: "Mon 30/11". */
export function formatDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

/** Day and time on the reader's own clock, as the sales screens print the same order. */
export function formatStamp(instant: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(instant));
}

/** Weekday names for 0 (Monday) to 6 (Sunday), as the API numbers them. */
export function weekdayName(day: number, locale: string): string {
  // 5 January 1970 was a Monday.
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(1970, 0, 5 + day)));
}

/**
 * Drops the doubled full stop after a weekday or date that ends in a dot of its own
 * ("pt.", "16.12.").
 */
export function oneFullStop(sentence: string): string {
  return sentence.replace(/(?<!\.)\.\.(?!\.)/g, ".");
}
