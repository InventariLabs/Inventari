import { useEffect } from "react";
import { useActiveProfile } from "@/hooks/useActiveProfile";
import { useThemeStore } from "@/store/themeStore";
import { applyThemeVariables } from "@/lib/moduleRegistry/registryI18nTheme";
import { resolveProfileThemeForMode } from "@/lib/profileTheme";

export { resolveProfileThemeForMode };

/**
 * Applies the active profile's `theme` map as CSS variables on `<html>`.
 *
 * Switching profile must visibly change the
 * app. Ordering matters — module theme overrides are applied first
 * (ModulesContext/ModuleShell), this hook runs afterwards, so the profile
 * wins on conflicting keys. Originals are saved and restored when the
 * profile changes (or the hook unmounts), mirroring the module theme
 * save/restore semantics.
 */
export function useProfileTheme() {
  const profile = useActiveProfile();
  const theme = profile?.theme ?? null;
  // The resolved theme, not the chosen mode: on "system" the mode says nothing
  // about which palette is on screen.
  const resolved = useThemeStore((s) => s.resolved);

  useEffect(() => {
    if (!theme || Object.keys(theme).length === 0) return;
    return applyThemeVariables(
      resolveProfileThemeForMode(theme, resolved === "dark"),
    );
  }, [theme, resolved]);
}
