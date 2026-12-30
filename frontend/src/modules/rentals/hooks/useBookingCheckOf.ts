import { useEffect, useMemo } from "react";

import { isForbiddenError } from "@/module-sdk";

import { payloadOf, type LineDraft } from "../lib/shelf";
import { useBookingPrices } from "./useBookingPrices";
import { useBookingCheck } from "./useRentals";

/**
 * Asks whether the chosen lines fit the window, and what they come to. Each
 * answer is read only while it is about what the form holds now.
 */
export function useBookingCheckOf(
  startsAt: string,
  endsAt: string,
  lines: LineDraft[],
) {
  const check = useBookingCheck();
  const requested = useMemo(() => payloadOf(lines), [lines]);
  const request = useMemo(
    () => ({
      starts_at: startsAt,
      ends_at: endsAt,
      lines: requested.map((entry) => entry.payload),
    }),
    [startsAt, endsAt, requested],
  );
  const asks =
    new Date(endsAt) > new Date(startsAt) && request.lines.length > 0;

  // React Query keeps `mutate` stable, so the debounced check can depend on it without
  // re-firing on every render.
  const checkAvailability = check.mutate;
  useEffect(() => {
    if (!asks) return;
    const timer = window.setTimeout(() => checkAvailability(request), 350);
    return () => window.clearTimeout(timer);
  }, [asks, request, checkAvailability]);

  const current = JSON.stringify(check.variables) === JSON.stringify(request);
  const answered = asks && current ? check.data : undefined;
  const keys = requested.map((entry) => entry.key);
  const price = useBookingPrices(answered, keys, asks);
  const failed = asks && current && check.isError;
  return {
    price,
    lines: request.lines,
    /** The answer's word on a line: its first part that does not fit. */
    failureOf: (key: number) =>
      answered?.lines.find((line) => !line.ok && keys[line.index] === key),
    ok: Boolean(answered?.ok),
    checking: asks && !answered && !failed,
    failed,
    forbidden: failed && isForbiddenError(check.error),
  };
}
