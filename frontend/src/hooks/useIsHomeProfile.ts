import { useActiveProfile } from "@/hooks/useActiveProfile";

/**
 * A home organization: screens speak of best-before dates and jar labels and
 * never ask for a batch code (a run still gets one, named automatically).
 */
export function useIsHomeProfile(): boolean {
  const profile = useActiveProfile();
  return profile?.seed_profile === "food_home";
}
