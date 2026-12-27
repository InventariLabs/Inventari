import { useState } from "react";
import { keepsUntil } from "@/module-sdk";

/**
 * A best-before proposed from the day the goods are made and the product's
 * shelf life until the person types one; ``reset`` hands the proposal back.
 */
export function useProposedBestBefore(
  madeOn: string,
  shelfLifeDays: number | null | undefined,
) {
  const [typed, setTyped] = useState<string | null>(null);
  return {
    value: typed ?? keepsUntil(shelfLifeDays, madeOn),
    set: setTyped,
    reset: () => setTyped(null),
  };
}
