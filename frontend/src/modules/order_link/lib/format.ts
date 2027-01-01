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

/**
 * English spells the month, as two bare numbers read either way round. A year
 * other than the reader's current one is written, so an old date is never read
 * as this year's.
 */
function dayAndMonth(locale: string, year: number): Intl.DateTimeFormatOptions {
  const spelled = locale.split("-")[0] === "en";
  const thisYear = year === new Date().getFullYear();
  return {
    day: spelled ? "numeric" : "2-digit",
    month: spelled ? "short" : "2-digit",
    year: thisYear ? undefined : "numeric",
  };
}

/** A calendar day (`YYYY-MM-DD`) with its weekday: "pon., 30.11". */
export function formatDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    ...dayAndMonth(locale, Number(day.slice(0, 4))),
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

/** Day and time on the reader's own clock, as the sales screens print the same order. */
export function formatStamp(instant: string, locale: string): string {
  const at = new Date(instant);
  return new Intl.DateTimeFormat(locale, {
    ...dayAndMonth(locale, at.getFullYear()),
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);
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
