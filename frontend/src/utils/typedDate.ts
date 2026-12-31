import { formatLocale } from "./formatters";

const plain = (word: string) =>
  word
    .normalize("NFD")
    .replace(/\p{M}|\./gu, "")
    .toLowerCase();

/** The day, month and year in the order the reader's locale writes them. */
function dateOrder(): string[] {
  return new Intl.DateTimeFormat(formatLocale(), {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  })
    .formatToParts(new Date(2026, 0, 2))
    .map((part) => part.type)
    .filter((type) => type !== "literal");
}

/** The number of the month a word names, short or in full; none if it fits two. */
function monthNamed(word: string): string | undefined {
  const typed = plain(word);
  if (typed.length < 3) return undefined;
  const long = new Intl.DateTimeFormat(formatLocale(), {
    day: "numeric",
    month: "long",
  });
  const fitting = Array.from({ length: 12 }, (_, index) => index).filter(
    (index) => {
      const name = long
        .formatToParts(new Date(2026, index, 1))
        .find((part) => part.type === "month")?.value;
      return plain(name ?? "").startsWith(typed);
    },
  );
  return fitting.length === 1 ? String(fitting[0] + 1) : undefined;
}

function namedParts(written: string[]): Record<string, string | undefined> {
  const word = written.findIndex((part) => !/^\d+$/.test(part));
  if (word >= 0) {
    // A written month leaves two numbers, and a date never puts the year first.
    const [day, year] = written.filter((_, index) => index !== word);
    return { day, month: monthNamed(written[word]), year };
  }
  const order =
    written[0].length === 4 ? ["year", "month", "day"] : dateOrder();
  return Object.fromEntries(order.map((type, index) => [type, written[index]]));
}

/**
 * The day (`yyyy-MM-dd`) a reader typed: the numbers in their locale's own
 * order, a written month as `formatDate` prints it, or the ISO form. Null where
 * the text names no day, so 13/05/2026 is refused in American English rather
 * than read the other way round.
 */
export function typedDate(text: string): string | null {
  const written = text
    .trim()
    .split(/[\s.,/-]+/)
    .filter(Boolean);
  if (written.length !== 3) return null;
  const { day, month, year } = namedParts(written);
  if (!/^\d{1,2}$/.test(day ?? "") || !/^\d{1,2}$/.test(month ?? "")) {
    return null;
  }
  if (!/^(\d{2}|[1-9]\d{3})$/.test(year ?? "")) return null;
  const fullYear = year?.length === 2 ? `20${year}` : year;
  const date = new Date(Number(fullYear), Number(month) - 1, Number(day));
  if (date.getMonth() !== Number(month) - 1 || date.getDate() !== Number(day)) {
    return null;
  }
  return [fullYear, month?.padStart(2, "0"), day?.padStart(2, "0")].join("-");
}
