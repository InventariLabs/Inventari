/** `months` after `day` (YYYY-MM-DD), held to the last day of a shorter month. */
export function addMonths(day: string, months: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(date, lastDay));
  return target.toISOString().slice(0, 10);
}

/** The cost of one visit over `parts` entries, to the cent; the shares add up. */
export function costShares(total: number, parts: number): number[] {
  const cents = Math.round(total * 100);
  const each = Math.floor(cents / parts);
  const leftOver = cents % parts;
  return Array.from(
    { length: parts },
    (_, index) => (each + (index < leftOver ? 1 : 0)) / 100,
  );
}

/**
 * The key one filled-in form is sent under, a version 4 UUID.
 * `crypto.randomUUID` needs HTTPS; this does not.
 */
export function recordKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}
