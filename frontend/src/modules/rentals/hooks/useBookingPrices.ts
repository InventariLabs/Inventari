import { useState } from "react";

import type { CheckPrices } from "../api/rentals";
import { typedAmount } from "../lib/money";

/** A price set by hand for the whole booking, with why. */
export type ManualPrice = { total: string; reason: string };

/**
 * The prices of the booking being made, as the last availability check answered, and
 * the price set by hand over them.
 *
 * `checked` is that answer, absent while a check runs; `applies` says the form still
 * asks for something that can be priced.
 */
export function useBookingPrices(
  checked: { prices?: CheckPrices | null } | undefined,
  applies: boolean,
) {
  const [manual, setManual] = useState<ManualPrice | null>(null);
  // Kept while the next check runs, so the section does not blink away.
  const [last, setLast] = useState<CheckPrices | null>(null);
  if (checked && (checked.prices ?? null) !== last) {
    setLast(checked.prices ?? null);
  }
  const prices = applies ? last : null;
  const total = prices && manual ? typedAmount(manual.total) : undefined;
  const reason = manual?.reason.trim() ?? "";
  return {
    prices,
    manual,
    setManual,
    /** A price set by hand needs an amount and why. */
    ready: !prices || !manual || Boolean(total && reason),
    /** What the booking is made with, beyond the computed price. */
    fields: total ? { manual_total: total, manual_reason: reason } : {},
  };
}
