import { useState } from "react";
import { useFlatUoms } from "@/modules/shared/hooks/useUoms";

/**
 * The quantity a scanning session's field holds for the line in hand.
 *
 * One scan is one piece of a counted unit. A measured one (g, ml, m) has no
 * such piece — "1" beside a 1000 ml line would record one millilitre per
 * tap — so the field starts at what the line still expects.
 */
export function useScanQuantity(
  symbol: string | null | undefined,
  remaining: number,
) {
  const { data: uoms } = useFlatUoms();
  const [typed, setTyped] = useState<string | null>(null);
  const uom = uoms?.find((u) => u.symbol === symbol);
  const measured = uom !== undefined && Number(uom.rounding) < 1;
  // Three places: the scale of a stored quantity, and no float tail.
  const start =
    measured && remaining > 0 ? String(Number(remaining.toFixed(3))) : "1";
  const value = typed ?? start;
  return {
    value,
    set: setTyped,
    /** What a scan records: the typed amount, the start where none is read. */
    amount: Number(value) || Number(start),
    reset: () => setTyped(null),
  };
}
