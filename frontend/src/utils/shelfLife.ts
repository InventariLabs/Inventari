import { addDays, format, parseISO } from "date-fns";
import { todayIso } from "./formatters";

/**
 * The day goods keep to: *from* (YYYY-MM-DD, today when left out) plus the
 * days a product card says they keep — sealed, opened or frozen. Empty when
 * the card names no number, so a form proposes nothing rather than today.
 *
 * Every screen that proposes a date from the card reads it here, the way the
 * server dates what it fills itself (`app.core.shelf_life.keeps_until`).
 */
export function keepsUntil(
  days: number | null | undefined,
  from: string = todayIso(),
): string {
  if (!days || !from) return "";
  return format(addDays(parseISO(from), days), "yyyy-MM-dd");
}
