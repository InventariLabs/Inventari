import { useEffect, useRef } from "react";
import { keepsUntil } from "@/module-sdk";

/** The product a new record's name or barcode matched, and its sealed days. */
interface MatchedShelfLife {
  id: string;
  shelfLifeDays: number | null;
}

/**
 * Proposes a new record's expiry from the matched product: today plus its sealed days.
 * Once per match, only into a field that is empty or still holds the previous proposal;
 * a typed or camera-read date stays, a cleared one stays cleared. The ref holds the
 * last proposal, or "".
 */
export function useProposedExpiry(
  matched: MatchedShelfLife | null,
  expiry: string,
  setExpiry: (date: string) => void,
) {
  const proposedFor = useRef<string | null>(null);
  const lastProposal = useRef("");
  useEffect(() => {
    if (!matched || proposedFor.current === matched.id) return;
    proposedFor.current = matched.id;
    const untouched = !expiry || expiry === lastProposal.current;
    const proposal = keepsUntil(matched.shelfLifeDays);
    if (!untouched || proposal === expiry) return;
    lastProposal.current = proposal;
    setExpiry(proposal);
  }, [matched, expiry, setExpiry]);
  return lastProposal;
}

/**
 * The expiry a freeze date proposes: that day plus the card's frozen days. Nothing when
 * either is missing; the field keeps what it holds.
 */
export function frozenExpiry(
  field: string,
  freezeDate: string,
  frozenDays: number | null | undefined,
): { expiry_date?: string } {
  if (field !== "freeze_date") return {};
  const proposal = keepsUntil(frozenDays, freezeDate);
  return proposal ? { expiry_date: proposal } : {};
}
