import { useActiveProfile } from "@/hooks/useActiveProfile";
import { useFocusModuleOptional } from "@/contexts/ModulesContext";

/**
 * Whether this organization works as an equipment and warehouse business.
 *
 * Two setups answer yes: the equipment and warehouse profile, and a
 * one-module organization whose chosen module is the warehouse. The second
 * keeps the neutral profile (`clean_core`) as its `seed_profile`, so reading
 * the profile id alone missed the firm that picked "just one module" →
 * Warehouse on first setup.
 */
export function useIsWarehouseWorkspace(): boolean {
  const profile = useActiveProfile();
  const focusModule = useFocusModuleOptional();
  return (
    profile?.seed_profile === "equipment_wms" || focusModule === "warehouse"
  );
}
