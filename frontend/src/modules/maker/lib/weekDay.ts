/**
 * A calendar day (`YYYY-MM-DD`) with its weekday: "śr., 30.12" short,
 * "Środa, 30.12" long. The year is written when it is not this one.
 */
export function weekDay(
  day: string,
  locale: string,
  weekday: "short" | "long" = "short",
): string {
  const [year, month, date] = day.slice(0, 10).split("-").map(Number);
  const value = new Date(year, month - 1, date);
  const written = new Intl.DateTimeFormat(locale, {
    weekday,
    day: "numeric",
    // English spells the month, as two bare numbers read either way round.
    month: locale.startsWith("en") ? "short" : "2-digit",
    ...(year !== new Date().getFullYear() && { year: "numeric" }),
  }).format(value);
  return weekday === "long"
    ? written.charAt(0).toLocaleUpperCase(locale) + written.slice(1)
    : written;
}
