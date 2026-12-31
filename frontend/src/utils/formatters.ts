/**
 * Formatting utilities: dates, money, quantities, byte sizes. `helpers.ts`
 * re-exports the date ones for its many importers; the dependency runs only
 * that way, so there is no import cycle.
 */
import i18next from "i18next";
import { QUANTITY_STEP } from "@/hooks/useUomPrecision";

type FormatDateFn = (key: string, options?: Record<string, unknown>) => string;

export type DateVariant =
  | "date"
  | "numeric"
  | "datetime"
  | "datetime-seconds"
  | "time"
  | "medium"
  | "day-month"
  | "day-month-time";

const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();

let organizationCountry: string | null = null;

/**
 * Tells the formatters which country the organization is in; `null` or an
 * empty value means "not set". Called where the organization is loaded
 * (`useOrganization`).
 */
export function setOrganizationCountry(country: string | null | undefined) {
  organizationCountry = country ? country.trim().toUpperCase() || null : null;
}

/**
 * The locale the date formatters hand to `Intl`: the interface language, with
 * English narrowed by the organization's country alone (the US or no country is
 * `en-US`, any other `en-GB`), since to `Intl` a bare "en" is American.
 *
 * The browser's region and a regional tag on the interface language are
 * deliberately not read: the backend has only the country when it prints a
 * document (`format_date_for`), and a screen must agree with its printout.
 */
export function formatLocale(): string {
  const language = i18next.language || "en";
  if (language.split("-")[0] !== "en") return language;
  return organizationCountry && organizationCountry !== "US"
    ? "en-GB"
    : "en-US";
}

/**
 * Cheap zone signature for the formatter cache: without it a formatter built
 * under one zone would keep serving after the zone changes. Two zones sharing
 * an offset share the formatter without changing any output.
 */
function zoneSignature(): number {
  return new Date().getTimezoneOffset();
}

function getDateFormatter(
  locale: string,
  variant: DateVariant,
  timeZone?: string,
): Intl.DateTimeFormat {
  // A named zone never collides with the numeric reader-zone signature.
  const key = `${locale}::${variant}::${timeZone ?? zoneSignature()}`;
  let formatter = dateFormatterCache.get(key);
  if (!formatter) {
    // English spells the month: 04/11/2026 is April 11 to a US reader and
    // 4 November to everyone else.
    const day: Intl.DateTimeFormatOptions = locale.startsWith("en")
      ? { day: "numeric", month: "short", year: "numeric" }
      : { day: "2-digit", month: "2-digit", year: "numeric" };
    // Numbers only, in the locale's own order, for a form control whose box
    // has no room for a written month.
    const numeric: Intl.DateTimeFormatOptions = {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    };
    const hm: Intl.DateTimeFormatOptions = {
      hour: "2-digit",
      minute: "2-digit",
    };
    const opts: Intl.DateTimeFormatOptions =
      variant === "time"
        ? hm
        : variant === "datetime"
          ? { ...day, ...hm }
          : variant === "datetime-seconds"
            ? { ...day, ...hm, second: "2-digit" }
            : variant === "day-month"
              ? { day: day.day, month: day.month }
              : variant === "day-month-time"
                ? { day: day.day, month: day.month, ...hm }
                : variant === "medium"
                  ? { day: "numeric", month: "short", year: "numeric" }
                  : variant === "numeric"
                    ? numeric
                    : day;
    formatter = new Intl.DateTimeFormat(
      locale,
      timeZone ? { ...opts, timeZone } : opts,
    );
    dateFormatterCache.set(key, formatter);
  }
  return formatter;
}

function renderDate(
  dateString: string | null | undefined,
  variant: DateVariant,
  fallback: string,
  timeZone?: string,
): string {
  if (!dateString) return fallback;
  const date = parseDateValue(dateString);
  if (isNaN(date.getTime())) return fallback;
  return getDateFormatter(formatLocale(), variant, timeZone).format(date);
}

/**
 * Format a value the backend pinned to the *organization's* clock.
 *
 * Three families of dates owe the reader different clocks:
 *
 * 1. **Calendar days**: date-only strings ("2026-09-06", a SQL DATE or an
 *    expiry printed on a carton). Zone-free, the written day is the shown day.
 *    Use `formatDate`.
 * 2. **Reader moments**: instants in the reader's own experience (created_at,
 *    launched_at, audit trail, delivery logs). Use `formatDate`, which renders
 *    in the browser's zone.
 * 3. **Org-clock days**: instants the backend pinned to the organization's
 *    calendar before storing (an attestation deadline is the end of its day in
 *    the org's zone, read as "last day to answer", never a time). In the
 *    browser's zone a reader east of the organization would see the next day.
 *    Render them here with the organization's zone, which `useFormatOrgDay`
 *    knows.
 *
 * The write side is the same contract: a day picked in a form travels as an
 * instant *inside* the organization's day (`instantInsideDay`), because the
 * backend reads arrivals through the org clock.
 *
 * Accepted consequence: the stored value is an instant, so moving the
 * organization's timezone re-dates saved deadlines on screen.
 */
export const formatDateInZone = (
  dateString: string | null | undefined,
  timeZone: string | undefined,
  // Date-only values keep the calendar-day path even when a zone is known:
  // routing a local midnight through a foreign zone would move the day.
  { variant = "date" }: { variant?: DateVariant } = {},
): string => {
  if (dateString && /^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
    return renderDate(dateString, variant, renderEmpty());
  }
  return renderDate(dateString, variant, renderEmpty(), timeZone);
};

/**
 * Parse a serialized date into the `Date` its writer meant.
 *
 * A value without a time part ("2026-09-06", a SQL DATE column) is a calendar
 * day. `new Date("2026-09-06")` would read it as UTC midnight, the previous day
 * for a reader west of UTC, so it is built as local midnight instead.
 */
function parseDateValue(dateString: string): Date {
  const calendarDay = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString);
  if (calendarDay) {
    return new Date(
      Number(calendarDay[1]),
      Number(calendarDay[2]) - 1,
      Number(calendarDay[3]),
    );
  }
  return new Date(dateString);
}

/** The placeholder for a missing or invalid date. */
function renderEmpty(): string {
  // An em dash, not a t() call: it reads the same in every language and is
  // safe before the translations load.
  return "\u2014";
}

export const formatDate = (
  dateString: string | null | undefined,
  // Unused; callers still pass `t`.
  _t?: FormatDateFn,
): string => renderDate(dateString, "date", renderEmpty());

/**
 * A day as numbers only ("09.12.2026", "12/09/2026"), in the locale's order,
 * for a date field whose box has no room for the month English spells out.
 * Lists and prose keep `formatDate`.
 */
export const formatDateNumeric = (
  dateString: string | null | undefined,
): string => renderDate(dateString, "numeric", renderEmpty());

/** "Jul 24, 2026" (en-US), "24 lip 2026" (pl). */
export const formatDateMedium = (
  dateString: string | null | undefined,
): string => renderDate(dateString, "medium", renderEmpty());

/**
 * A day of the current year without its year ("06.12" in pl, "Dec 6" in en-US),
 * for a phone's row with one line for its facts. Any other year is written in
 * full, so an old date is never read as this year's.
 */
export const formatDayMonth = (
  dateString: string | null | undefined,
): string =>
  dateString?.slice(0, 4) === todayIso().slice(0, 4)
    ? renderDate(dateString, "day-month", renderEmpty())
    : formatDate(dateString);

/**
 * Compact date range: "24–30 Jul 2026" within a month, "24 Jul – 2 Aug 2026"
 * within a year, otherwise two full dates.
 */
export function formatDateRange(
  startString: string | null | undefined,
  endString: string | null | undefined,
): string {
  if (!startString || !endString) return renderEmpty();
  const start = parseDateValue(startString);
  const end = parseDateValue(endString);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return renderEmpty();
  const locale = formatLocale();
  const parts = (d: Date) =>
    Object.fromEntries(
      new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
        .formatToParts(d)
        .filter((p) => p.type !== "literal")
        .map((p) => [p.type, p.value]),
    );
  const s = parts(start);
  const e = parts(end);
  const dash = "\u2013";
  if (s.year === e.year && s.month === e.month)
    return `${s.day}${dash}${e.day} ${e.month} ${e.year}`;
  if (s.year === e.year)
    return `${s.day} ${s.month} ${dash} ${e.day} ${e.month} ${e.year}`;
  return `${s.day} ${s.month} ${s.year} ${dash} ${e.day} ${e.month} ${e.year}`;
}

export const formatDateTime = (
  dateString: string | null | undefined,
  _t?: FormatDateFn,
): string => renderDate(dateString, "datetime", renderEmpty());

/**
 * A moment of the current year without its year ("25.12, 19:44" in pl), as
 * `formatDayMonth` does for a day. The year is the reader's, not the one the
 * timestamp is written in.
 */
export const formatDayMonthTime = (
  dateString: string | null | undefined,
): string =>
  dateString &&
  parseDateValue(dateString).getFullYear() === new Date().getFullYear()
    ? renderDate(dateString, "day-month-time", renderEmpty())
    : formatDateTime(dateString);

/**
 * `formatDateTime` with seconds, for logs where several rows land inside one
 * minute (webhook retries) and their order is the point.
 */
export const formatDateTimePrecise = (
  dateString: string | null | undefined,
): string => renderDate(dateString, "datetime-seconds", renderEmpty());

export const formatTime = (
  dateString: string | null | undefined,
  _t?: FormatDateFn,
): string => renderDate(dateString, "time", renderEmpty());

/**
 * When something in a journal happened: the clock time if it was on the
 * reader's today, the date otherwise.
 */
export function formatRecentMoment(
  dateString: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!dateString) return renderEmpty();
  const at = parseDateValue(dateString);
  if (isNaN(at.getTime())) return renderEmpty();
  const sameDay =
    at.getFullYear() === now.getFullYear() &&
    at.getMonth() === now.getMonth() &&
    at.getDate() === now.getDate();
  return sameDay ? formatTime(dateString) : formatDate(dateString);
}

const monthFormatterCache = new Map<string, Intl.DateTimeFormat>();

/** Long month name; `month` is 1-based (1 = January). */
export function formatMonthName(year: number, month: number): string {
  if (!Number.isInteger(month) || month < 1 || month > 12) return renderEmpty();
  const locale = formatLocale();
  let formatter = monthFormatterCache.get(`${locale}::${zoneSignature()}`);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { month: "long" });
    monthFormatterCache.set(`${locale}::${zoneSignature()}`, formatter);
  }
  return formatter.format(new Date(year, month - 1, 1));
}

/**
 * A quantity or amount off the wire, as a number to compute with.
 *
 * The API sends these as exact strings. Anything that adds, compares or
 * subtracts one converts here, and gets `null` for a value that was absent or
 * is not a number, so "no answer" never turns into a zero.
 */
export function toAmount(
  value: string | number | null | undefined,
): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "string" ? parseFloat(value) : value;
  return Number.isFinite(n) ? n : null;
}

/**
 * An amount written the way the reader's language writes money. `locale`
 * defaults to the interface language. Prefer `useMoney`, which supplies both
 * the currency and the locale.
 */
export function formatMoney(
  amount: number | string | null | undefined,
  currency?: string | null,
  locale?: string,
): string {
  if (amount == null || amount === "") return "\u2014";
  const n = typeof amount === "string" ? parseFloat(amount) : amount;
  if (!Number.isFinite(n)) return "\u2014";
  const resolvedLocale = locale ?? i18next.language ?? "en";
  try {
    if (currency) {
      return new Intl.NumberFormat(resolvedLocale, {
        style: "currency",
        currency,
        currencyDisplay: "symbol",
      }).format(n);
    }
    // Without a currency a question mark says so: a bare number would pass for
    // a complete amount.
    return `${new Intl.NumberFormat(resolvedLocale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n)}\u00a0?`;
  } catch {
    const fallback = n.toFixed(2);
    return currency ? `${fallback} ${currency}` : `${fallback}\u00a0?`;
  }
}

/**
 * The decimal places a currency writes: 2 for PLN, none for JPY. Throws on a
 * code the runtime cannot format.
 */
export function currencyPlaces(currency: string, locale?: string): number {
  return (
    new Intl.NumberFormat(locale ?? i18next.language ?? "en", {
      style: "currency",
      currency,
    }).resolvedOptions().minimumFractionDigits ?? 2
  );
}

/**
 * The price of one unit (a gram, a millilitre, a piece) as money.
 *
 * From one currency unit up it keeps the currency's own places: 29.233945
 * reads 29.23. Below one it is a real unit price (0.125 or 0.00699 a gram)
 * that those places would round away, so it keeps up to six, as many as a
 * stored price has.
 */
export function formatUnitPrice(
  amount: number | string | null | undefined,
  currency: string | null | undefined,
  locale?: string,
): string {
  if (amount == null || amount === "") return "\u2014";
  const n = typeof amount === "string" ? parseFloat(amount) : amount;
  if (!Number.isFinite(n)) return "\u2014";
  const resolvedLocale = locale ?? i18next.language ?? "en";
  const belowOne = Math.abs(n) < 1;
  // Without a currency, the number and a question mark, as formatMoney does.
  if (!currency)
    return `${new Intl.NumberFormat(resolvedLocale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: belowOne ? 6 : 2,
    }).format(n)}\u00a0?`;
  try {
    const own = currencyPlaces(currency, resolvedLocale);
    return new Intl.NumberFormat(resolvedLocale, {
      style: "currency",
      currency,
      currencyDisplay: "symbol",
      minimumFractionDigits: own,
      // Also for a currency with no minor unit (JPY), whose own places are 0.
      maximumFractionDigits: belowOne ? Math.max(own, 6) : own,
    }).format(n);
  } catch {
    return formatMoney(n, currency, resolvedLocale);
  }
}

/**
 * Today as `yyyy-MM-dd` in the user's own timezone. `toISOString()` answers in
 * UTC, which east of Greenwich is yesterday between midnight and the offset.
 */
export function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Today's date for an export filename — see {@link todayIso}. */
export function getTodayFilename(): string {
  return todayIso();
}

/**
 * Human-readable file size, with the reader's decimal mark: `B` under 1 KiB,
 * `KB` under 1 MiB, `MB` above. `utils/fileValidation.ts` does not use it: its
 * fixed limit is always in MB.
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${formatNumberLocale(bytes / 1024, 1)} KB`;
  return `${formatNumberLocale(bytes / (1024 * 1024), 1)} MB`;
}

/**
 * Display symbol for a currency code ("EUR" → "€", "PLN" → "zł" in a Polish
 * locale). The raw code when the runtime cannot format it, an empty string
 * when no currency is given.
 */
export function currencySymbol(
  currency: string | null | undefined,
  locale?: string,
): string {
  if (!currency) return "";
  const resolvedLocale = locale ?? i18next.language ?? "en";
  try {
    const parts = new Intl.NumberFormat(resolvedLocale, {
      style: "currency",
      currency,
      currencyDisplay: "symbol",
    }).formatToParts(0);
    return parts.find((p) => p.type === "currency")?.value ?? currency;
  } catch {
    return currency;
  }
}

/** The unit's step with the column's padding stripped: "0.001000" is 0.001. */
export function stepText(
  rounding: string | number | null | undefined,
): string | null {
  if (rounding == null || rounding === "") return null;
  const text = String(rounding).trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  return text.includes(".") ? text.replace(/\.?0+$/, "") || "0" : text;
}

/**
 * Decimal places the unit's step leaves: three for a kilogram, none for a
 * piece. Counted off the step without the padding its `numeric(12,6)` column
 * adds ("0.001000" is a thousandth).
 *
 * This is how many places an input accepts, not how many a stored quantity
 * displays: see `formatQuantityValue`.
 */
export function decimalsAllowedBy(
  rounding: string | number | null | undefined,
): number {
  const step = stepText(rounding);
  if (step === null || !step.includes(".")) return 0;
  return step.length - step.indexOf(".") - 1;
}

/**
 * The number a reader should see for a quantity, in their own language,
 * thousands grouped. For reading only: never hand it back to an input or a
 * file.
 *
 * With `rounding` the unit's step may widen the places, but never below the
 * three the quantity columns store: the step says how finely an amount is
 * typed, not what a record holds. A pack of rice cooked down by 100 g is 0.9
 * pack, and cutting to the step would print "1 pack". Without `rounding` the
 * value keeps the places it arrived with, at most four. Padding zeros are
 * dropped either way, so a piece stored as "1.000" does not read as divisible.
 */
export function formatQuantityValue(
  value: number | string | null | undefined,
  rounding?: string | number | null,
  locale?: string,
): string {
  if (value === null || value === undefined || value === "") return "";
  const text = String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) return text;

  const trimmed = formatDecimalQty(text);
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return trimmed;
  const decimals =
    rounding == null
      ? (trimmed.split(".")[1]?.length ?? 0)
      : Math.max(decimalsAllowedBy(rounding), decimalsAllowedBy(QUANTITY_STEP));
  try {
    return new Intl.NumberFormat(locale ?? i18next.language ?? "en", {
      maximumFractionDigits: decimals,
    }).format(n);
  } catch {
    return trimmed;
  }
}

/**
 * A quantity with its unit, or bare when the product has no unit recorded:
 * defaulting to "pcs" would make 500 g of something read as 500 pieces.
 */
export function formatQuantity(
  quantity: number | string | null | undefined,
  unitSymbol?: string | null,
  rounding?: string | number | null,
): string {
  if (quantity === null || quantity === undefined || quantity === "") return "";
  const symbol = unitSymbol?.trim();
  const amount = formatQuantityValue(quantity, rounding);
  return symbol ? `${amount} ${symbol}` : amount;
}

/**
 * A decimal amount without the zero padding the database carries ("2.0000"),
 * and without the tail of a division that never ends: anything longer than
 * `maxDecimals` is rounded. A value too small to survive the rounding keeps
 * enough digits, up to eight, to stay non-zero, because "0" would be a
 * different claim. Non-numeric input is returned untouched.
 */
export function formatDecimalQty(
  value: number | string | null | undefined,
  maxDecimals = 4,
): string {
  if (value === null || value === undefined || value === "") return "";
  const text = String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) return text;
  if (!text.includes(".")) return text;

  const trim = (input: string) => input.replace(/\.?0+$/, "") || "0";
  const decimals = text.split(".")[1].length;
  if (decimals <= maxDecimals) return trim(text);

  const n = Number(text);
  if (!Number.isFinite(n)) return trim(text);
  const rounded = n.toFixed(maxDecimals);
  if (Number(rounded) === 0 && n !== 0) return trim(n.toFixed(8));
  return trim(rounded);
}

/** How many decimals a locale-written quantity keeps before rounding. */
const MAX_QTY_DECIMALS = 4;

/** Below this a value would round away to "0", which is a different claim. */
const TOO_SMALL_TO_ROUND = 10 ** -MAX_QTY_DECIMALS;

/**
 * A decimal-string quantity as this reader writes numbers: the rounding of
 * `formatDecimalQty`, with the reader's thousands separator and decimal mark.
 *
 * `maxDecimals` caps the places for a caller that counts in fewer (a recipe's
 * fractions say one). Without it they are the app-wide four, and a quantity
 * too small for four keeps up to eight: "0" would say the stock is gone.
 */
export function formatQuantityLocale(
  value: string | number,
  maxDecimals?: number,
  locale?: string,
): string {
  // Both shapes arrive: a computed number and the wire's Decimal string.
  const text = typeof value === "number" ? String(value) : value;
  const n = Number(text);
  if (text === "" || !Number.isFinite(n)) return text;
  const decimals =
    maxDecimals ??
    (n !== 0 && Math.abs(n) < TOO_SMALL_TO_ROUND ? 8 : MAX_QTY_DECIMALS);
  return new Intl.NumberFormat(locale ?? i18next.language ?? "en", {
    maximumFractionDigits: decimals,
  }).format(n);
}

/**
 * A plain screen number (kilograms, days, kilocalories) as the reader writes
 * it, where `toFixed` always writes a point. Like `toFixed`, `decimals` is the
 * minimum as well as the maximum, so a trailing zero stays.
 */
export function formatNumberLocale(
  value: number | string | null | undefined,
  decimals = 2,
  locale?: string,
): string {
  const n = typeof value === "string" ? parseFloat(value) : value;
  if (n == null || !Number.isFinite(n)) return renderEmpty();
  return new Intl.NumberFormat(locale ?? i18next.language ?? "en", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(n);
}

/**
 * A number as typed into a text box, spelled the way the API reads one.
 *
 * Only in a language that writes a decimal comma does "12,5" become "12.5",
 * and there the language's thousands separators go: "1.250,50" typed in German
 * and "1 250,50" in Polish are both "1250.50". Elsewhere "1,250" is more than a
 * thousand, and turning its comma into a point would record 1.25 without a word.
 *
 * Read typed text once: "1,125" becomes "1.125", which read again in German is
 * more than a thousand.
 */
export function typedDecimal(text: string): string {
  const written = text.trim();
  return readsDecimalComma()
    ? withoutThousands(written).replace(",", ".")
    : written;
}

/** One to three digits, then groups of exactly three, then a decimal comma. */
const GROUPED = /^[+-]?[1-9]\d{0,2}([. ])\d{3}(?:\1\d{3})*(?:,\d*)?$/;

function withoutThousands(written: string): string {
  const spaced = written.replace(/[\u00a0\u202f]/g, " ");
  const typed = GROUPED.exec(spaced)?.[1];
  if (!typed) return written;
  const own = new Intl.NumberFormat(i18next.language ?? "en")
    .formatToParts(1234567)
    .find((part) => part.type === "group")?.value;
  const reads =
    typed === "."
      ? own === "." && !countryWritesDecimalPoint()
      : own !== undefined && /\s/.test(own);
  return reads ? spaced.replaceAll(typed, "") : written;
}

/**
 * Whether the organization's country writes 1.25 with a point, as Switzerland
 * and Mexico do. Asked in the country's main language, whatever the reader's.
 */
function countryWritesDecimalPoint(): boolean {
  if (!organizationCountry || !/^[A-Z]{2}$/.test(organizationCountry)) {
    return false;
  }
  const { language } = new Intl.Locale(`und-${organizationCountry}`).maximize();
  // Latin digits: Arabic ones come with a mark of their own.
  return new Intl.NumberFormat(`${language}-${organizationCountry}`, {
    numberingSystem: "latn",
  })
    .format(1.5)
    .includes(".");
}

/**
 * `typedDecimal` for a line somebody may copy from a book in another language:
 * "2,5" is two and a half in a language that writes a decimal point too. Null
 * where the text is no amount or reads two ways, as "1,500" does there; the
 * caller asks instead of recording either.
 */
export function typedDecimalInEitherMark(text: string): string | null {
  const typed = typedDecimal(text);
  if (/^[1-9]\d{0,2},\d{3}$/.test(typed)) return null;
  const plain = typed.replace(",", ".");
  return /^\d+(?:\.\d+)?$/.test(plain) ? plain : null;
}

/** `typedDecimal` for a caller that needs the number; `NaN` where there is none. */
export function typedNumber(text: string): number {
  const written = typedDecimal(text);
  if (written === "") return Number.NaN;
  const value = Number(written);
  return Number.isFinite(value) ? value : Number.NaN;
}

/** What a box says under text that is no number; nothing while it is empty. */
export function typedNumberError(text: string): string | undefined {
  if (text.trim() === "" || !Number.isNaN(typedNumber(text))) return undefined;
  return i18next.t("common:errors.unreadableNumber", {
    example: decimalForInput(1200.5),
  });
}

/**
 * A stored decimal as it opens in a text box: no padding zeros and the reader's
 * decimal mark, so `typedDecimal` reads it back. No thousands separator, which
 * could not be read back.
 */
export function decimalForInput(
  value: number | string | null | undefined,
  maxDecimals = 6,
): string {
  const text = formatDecimalQty(value, maxDecimals);
  return readsDecimalComma() ? text.replace(".", ",") : text;
}

/** `decimalForInput` for a stored price: at least two decimal places. */
export function moneyForInput(
  value: number | string | null | undefined,
): string {
  const text = decimalForInput(value);
  if (!text) return text;
  const mark = readsDecimalComma() ? "," : ".";
  const [whole, decimals = ""] = text.split(mark);
  return `${whole}${mark}${decimals.padEnd(2, "0")}`;
}

export function readsDecimalComma(): boolean {
  return new Intl.NumberFormat(i18next.language ?? "en")
    .format(1.5)
    .includes(",");
}

/** How many decimals a percent keeps before a too-small value widens it. */
const MAX_PERCENT_DECIMALS = 4;

/**
 * Decimal places the value is written with, without trailing zeros: "20.750"
 * keeps two.
 *
 * Only a string has a written form. A number may be computed by division and
 * carry a float's tail ("33.333333333333336" for a third), so it counts as 0
 * and the caller's `decimals` decide.
 */
function writtenDecimals(value: number | string | null | undefined): number {
  if (typeof value !== "string") return 0;
  const text = value.trim();
  if (/^-?\d+$/.test(text)) return 0;
  if (/^-?\d+\.\d+$/.test(text)) {
    return text.replace(/\.?0+$/, "").split(".")[1]?.length ?? 0;
  }
  return 0;
}

/**
 * A percentage as the reader writes it: "30,5%" on a Polish screen, with the
 * space French keeps before the sign.
 *
 * The value is in percent points (30 means 30%); `Intl` counts in fractions.
 * `decimals` is the minimum: 23 stays "23,0%" when one place was asked for. A
 * number is also rounded to it, while a string (the wire's rate) grows the
 * places to the digits it carries, up to four, so "20.75" does not become
 * "20,8%".
 */
export function formatPercentLocale(
  value: number | string | null | undefined,
  decimals = 0,
  locale?: string,
): string {
  const n = typeof value === "string" ? parseFloat(value) : value;
  if (n == null || !Number.isFinite(n)) return renderEmpty();
  const asked = Math.max(decimals, writtenDecimals(value));
  const capped = Math.min(MAX_PERCENT_DECIMALS, asked);
  // A value too small for the places that will be printed keeps enough of them
  // to stay non-zero: "0%" would say there is nothing there. Compare with
  // `capped`, the count applied, not `asked`: a "0.00001" written with five
  // places would slip past the four-place cap and read "0,0%".
  //
  // A written string may run to eight places; a computed number stops at its
  // first significant digit, or 100/3000 would read "0,03333333%".
  const tooSmall = n !== 0 && Math.abs(n) < 10 ** -capped;
  const significantPlaces = tooSmall
    ? Math.min(8, Math.ceil(-Math.log10(Math.abs(n))))
    : capped;
  const places = !tooSmall
    ? capped
    : typeof value === "string"
      ? Math.max(8, asked)
      : significantPlaces;
  return new Intl.NumberFormat(locale ?? i18next.language ?? "en", {
    style: "percent",
    // Never above the places printed: Intl would throw a RangeError.
    minimumFractionDigits: Math.min(decimals, places),
    maximumFractionDigits: places,
  }).format(n / 100);
}

/**
 * `2026-12-01` + `09:00` on the organization's clock → the instant it names.
 *
 * The write side of `formatDateInZone` for a form that asks a day *and* a time.
 * The offset is read twice, because the first guess can land on the far side of
 * a DST edge.
 */
export function zonedWallTimeToInstant(
  dayIso: string,
  time: string,
  timeZone: string | undefined,
): Date {
  const [year, month, day] = dayIso.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  if (timeZone === undefined) {
    return new Date(year, (month ?? 1) - 1, day ?? 1, hour ?? 0, minute ?? 0);
  }
  const naive = Date.UTC(
    year,
    (month ?? 1) - 1,
    day ?? 1,
    hour ?? 0,
    minute ?? 0,
  );
  const first = zoneOffsetMs(naive, timeZone);
  const corrected = zoneOffsetMs(naive - first, timeZone);
  return new Date(naive - corrected);
}

/** An instant → the day and time the organization's clock shows. */
export function instantToZonedWall(
  instantIso: string,
  timeZone: string | undefined,
): { date: string; time: string } {
  const date = new Date(instantIso);
  if (timeZone === undefined) {
    const pad = (value: number) => String(value).padStart(2, "0");
    return {
      date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
      time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
    };
  }
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date)) {
    parts[part.type] = part.value;
  }
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour === "24" ? "00" : parts.hour}:${parts.minute}`,
  };
}

function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant))) {
    parts[part.type] = part.value;
  }
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - instant;
}
