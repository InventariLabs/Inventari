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
