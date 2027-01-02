import { useOrganization } from "@/modules/settings/hooks/useOrganization";
import { useProfiles } from "@/modules/onboarding/hooks/useOnboarding";
import type { ProductProfile } from "@/types";

/**
 * The organization's active product profile. A core hook, as `src/components/`
 * may not import from `@/modules/*`.
 */
export function useActiveProfile(): ProductProfile | null {
  const { data: org } = useOrganization();
  const { data: profiles } = useProfiles();
  return profiles?.find((p) => p.id === org?.active_profile_id) ?? null;
}

/**
 * Whether `useActiveProfile` is null only because the answer is on its way: a page
 * laid out by the profile waits instead of drawing the other layout first.
 */
export function useActiveProfilePending(): boolean {
  const { isLoading: isOrgLoading } = useOrganization();
  const { isLoading: areProfilesLoading } = useProfiles();
  return isOrgLoading || areProfilesLoading;
}
