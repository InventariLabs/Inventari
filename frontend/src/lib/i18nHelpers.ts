import type { TFunction } from "i18next";

import { formatQuantityValue } from "@/utils/formatters";
import type { TranslateFn } from "@/types/i18n";

/**
 * Wraps `t` for keys built at run time (`statuses.${status}`), which its typed
 * signature refuses.
 */
export function makeTDynamic(
  t: TFunction,
): (key: string, opts?: Record<string, unknown>) => string {
  return (key: string, opts?: Record<string, unknown>) =>
    t(key as Parameters<typeof t>[0], opts) as string;
}

/**
 * A unit of measure as the reader's language writes it. Every screen takes the
 * word from here: the symbol on the record is the catalogue's own ("pcs"), and
 * the `unit-symbol-unresolved` detector keeps it out of every other render.
 * The translations live under `common:units.<symbol>`, mirrored in the backend
 * and guarded by `check-units-labels`; a unit nobody translated keeps its
 * symbol.
 *
 * No unit gives an empty string, not an em dash: in a sentence, a dash after a
 * quantity ("1 —") reads as a unit. A table's own unit column writes its "no
 * value" dash itself, and so do the capacity rows of the locations list, with
 * a tooltip that says why. Callers with an amount in hand want
 * `formatQuantityLocalized`.
 */
export function unitLabel(
  t: TranslateFn,
  symbol: string | null | undefined,
  count?: number,
): string {
  const unit = symbol?.trim();
  if (!unit) return "";
  return t(`common:units.${unit}`, { defaultValue: unit, count });
}

/** What the analytics API calls the bucket of products without a category. */
const UNCATEGORIZED_BUCKET = "Uncategorized";

/**
 * A product category as the reader's language names it. Every screen that shows
 * a category goes through here: the name lives in the catalogues, keyed by the
 * category's code, and `name` on the record is only the seed's fallback.
 *
 * `categories:codes` carries every module's seeded codes, because a picker in
 * the core shell cannot reach a module's own namespace. A module may mirror its
 * codes in its namespace for its own screens (equipment does); the one-source
 * gate holds the mirrored values equal.
 */
export function categoryLabel(
  t: TranslateFn,
  code: string | null | undefined,
  name: string,
): string {
  // The statistics and rotation reports send this bucket under its English
  // name and with no code to look up.
  if (!code)
    return name === UNCATEGORIZED_BUCKET ? t("common:noCategory") : name;
  return t(`categories:codes.${code}`, { defaultValue: name });
}

/**
 * `quantity` followed by its unit in the reader's language, or on its own.
 *
 * `rounding` is the unit's own step (`uom.rounding`) and decides how many
 * decimal places show. A caller that only knows a symbol leaves it out, and the
 * value keeps the precision it arrived with.
 */
export function formatQuantityLocalized(
  t: TranslateFn,
  quantity: number | string | null | undefined,
  symbol: string | null | undefined,
  rounding?: string | number | null,
): string {
  if (quantity === null || quantity === undefined || quantity === "") return "";
  // The count picks a word unit's plural ("6 bottles"); a unit with no plural
  // forms in the catalogue ("kg") answers its one form for any count.
  const count = Number(quantity);
  const unit = unitLabel(t, symbol, Number.isFinite(count) ? count : undefined);
  const amount = formatQuantityValue(quantity, rounding);
  return unit ? `${amount} ${unit}` : amount;
}
