import { useActiveProfile } from "@/hooks/useActiveProfile";
import { useFocusModuleOptional } from "@/contexts/ModulesContext";

/**
 * Equipment and warehouse profile, or a one-module organization on the warehouse,
 * which keeps the `clean_core` seed profile.
 */
export function useIsWarehouseWorkspace(): boolean {
  const profile = useActiveProfile();
  const focusModule = useFocusModuleOptional();
  return (
    profile?.seed_profile === "equipment_wms" || focusModule === "warehouse"
  );
}
