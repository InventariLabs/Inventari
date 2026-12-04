import type { TFunction } from "i18next";
import { formatQuantityValue } from "@/utils/formatters";

/** The units a step's time is written in, as minutes in one of each. */
export const DURATION_UNITS = [
  { id: "minutes", minutes: 1 },
  { id: "hours", minutes: 60 },
  { id: "days", minutes: 1440 },
] as const;

export type DurationUnit = (typeof DURATION_UNITS)[number]["id"];

function minutesIn(unit: DurationUnit): number {
  return DURATION_UNITS.find((each) => each.id === unit)?.minutes ?? 1;
}

/**
 * The unit a stored number of minutes reads best in: whole days, else whole
 * hours, else minutes — ten days of curing is "10 days", not "14400 min".
 */
export function unitOf(
  minutes: string | number | null | undefined,
): DurationUnit {
  const value = Number(minutes);
  if (!Number.isFinite(value) || value <= 0) return "minutes";
  if (value % 1440 === 0) return "days";
  if (value % 60 === 0) return "hours";
  return "minutes";
}

/** Minutes as a number of *unit*, trimmed: "1.5" hours, "10" days. */
export function inUnit(
  minutes: string | number | null | undefined,
  unit: DurationUnit,
): string {
  if (minutes === null || minutes === undefined || minutes === "") return "";
  const value = Number(minutes);
  if (!Number.isFinite(value)) return "";
  return String(Number((value / minutesIn(unit)).toFixed(2)));
}

/** A number typed in *unit* as minutes, the way the step is stored. */
export function toMinutes(typed: string, unit: DurationUnit): string {
  const text = typed.trim();
  if (text === "") return "";
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0) return text;
  return String(Number((value * minutesIn(unit)).toFixed(2)));
}

/**
 * A stored time as a person says it, in the unit it fills: "1 h",
 * "10 days". Empty for no time.
 */
export function formatDuration(
  t: TFunction<"maker">,
  minutes: string | number | null | undefined,
): string {
  if (minutes === null || minutes === undefined || minutes === "") return "";
  const unit = unitOf(minutes);
  const value = inUnit(minutes, unit);
  const options = { count: Number(value), value: formatQuantityValue(value) };
  if (unit === "days") return t("maker:steps.duration.days", options);
  if (unit === "hours") return t("maker:steps.duration.hours", options);
  return t("maker:steps.duration.minutes", options);
}
