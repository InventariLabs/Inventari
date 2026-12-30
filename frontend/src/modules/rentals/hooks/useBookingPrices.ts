import { useState } from "react";

import type { CheckPrices } from "../api/rentals";
import { typedAmount } from "../lib/money";

/** A price set by hand for the whole booking, with why. */
export type ManualPrice = { total: string; reason: string };

/** The prices of one answer, with whose line each of its indexes is. */
type Priced = { prices: CheckPrices | null; keys: number[] };

/** What one line comes to: its share of the answer's lines, and how it counted. */
function lineOf({ prices, keys }: Priced, key: number) {
  const own = (prices?.lines ?? []).filter((line) => keys[line.index] === key);
  if (!own.length || own.some((line) => line.amount == null)) return undefined;
  return {
    amount: own.reduce((sum, line) => sum + Math.round(+line.amount! * 100), 0),
    counted: own[0].counted,
  };
}

/**
 * The prices of the booking being made, as the last availability check answered, and
 * the price set by hand over them.
 *
 * `checked` is that answer, absent while a check runs; `applies` says the form still
 * asks for something that can be priced.
 */
export function useBookingPrices(
  checked: { prices?: CheckPrices | null } | undefined,
  keys: number[],
  applies: boolean,
) {
  const [manual, setManual] = useState<ManualPrice | null>(null);
  // Kept while the next check runs, so the section does not blink away.
  const [last, setLast] = useState<Priced>({ prices: null, keys: [] });
  if (checked && (checked.prices ?? null) !== last.prices) {
    setLast({ prices: checked.prices ?? null, keys });
  }
  const prices = applies ? last.prices : null;
  const total = prices && manual ? typedAmount(manual.total) : undefined;
  const reason = manual?.reason.trim() ?? "";
  return {
    prices,
    manual,
    setManual,
    /** A line's amount and counted period, where it has a price. */
    lineOf: (key: number) => {
      const line = prices ? lineOf(last, key) : undefined;
      return line && { ...line, amount: line.amount / 100 };
    },
    /** A price set by hand needs an amount and why. */
    ready: !prices || !manual || Boolean(total && reason),
    /** What the booking is made with, beyond the computed price. */
    fields: total ? { manual_total: total, manual_reason: reason } : {},
  };
}
