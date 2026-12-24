import { useId, useLayoutEffect } from "react";
import { create } from "zustand";

/** Who asks for the bar: the page's header, or a part of the page itself. */
export type ActionBarOrigin = "header" | "page";

interface ActionBarClaim {
  id: string;
  origin: ActionBarOrigin;
}

interface ActionBarState {
  claims: ActionBarClaim[];
  claim: (claim: ActionBarClaim) => void;
  release: (id: string) => void;
}

/**
 * The claims on the one bar at the bottom of a phone's screen. While there is
 * one, the shell puts its module navigation away.
 */
export const useActionBarStore = create<ActionBarState>((set) => ({
  claims: [],
  claim: (claim) => set((state) => ({ claims: [...state.claims, claim] })),
  release: (id) =>
    set((state) => ({ claims: state.claims.filter((c) => c.id !== id) })),
}));

/**
 * A part of the page that is being worked in (an open form, the packing step)
 * holds what its button needs, so it goes before the header; between two
 * alike, the later one.
 */
function barOwner(claims: ActionBarClaim[]): string | undefined {
  const fromPage = claims.filter((claim) => claim.origin === "page");
  return (fromPage.at(-1) ?? claims.at(-1))?.id;
}

/** Asks for the bar while `wanted`, and says whether the caller has it. */
export function useActionBarClaim(
  origin: ActionBarOrigin,
  wanted: boolean,
): boolean {
  const id = useId();
  const claim = useActionBarStore((state) => state.claim);
  const release = useActionBarStore((state) => state.release);
  useLayoutEffect(() => {
    if (!wanted) return;
    claim({ id, origin });
    return () => release(id);
  }, [claim, release, id, origin, wanted]);
  return useActionBarStore((state) => barOwner(state.claims) === id);
}
