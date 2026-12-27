import { useEffect } from "react";
import { useActiveProfile } from "@/hooks/useActiveProfile";
import { useThemeStore } from "@/store/themeStore";
import { applyThemeVariables } from "@/lib/moduleRegistry/registryI18nTheme";

/**
 * Profile ramps are light-mode and, inline on `<html>`, beat the `.dark` tokens,
 * so in dark mode steps are remapped as index.css does: tints to the dark end,
 * text 700 to 400 (≈5.9:1 on surface-card in blue; 500 would be ≈4.0:1). Steps
 * without a counterpart pass through.
 */
const DARK_STEP_MAP: Record<string, string> = {
  "50": "900",
  "100": "900",
  "200": "800",
  "300": "700",
  "400": "700",
  "700": "400",
};

export function resolveProfileThemeForMode(
  theme: Record<string, string>,
  isDark: boolean,
): Record<string, string> {
  if (!isDark) return theme;
  const resolved: Record<string, string> = {};
  Object.entries(theme).forEach(([varName, value]) => {
    const match = /^(--color-.+-)(\d{2,3})$/.exec(varName);
    const target = match ? DARK_STEP_MAP[match[2]] : undefined;
    if (match && target) {
      const replacement = theme[`${match[1]}${target}`];
      // A step missing from a partial ramp is dropped, not kept light (a
      // near-white blob on dark), so index.css supplies its dark value.
      if (replacement === undefined) return;
      resolved[varName] = replacement;
      return;
    }
    resolved[varName] = value;
  });
  // `text-on-primary` uses the profile's 300, read before the remap (remapped 700
  // is only 4.1:1 on surface-raised); without a 300, the remapped 700.
  const brandText =
    theme["--color-primary-300"] ?? resolved["--color-primary-700"];
  if (brandText !== undefined) resolved["--on-primary"] = brandText;
  return resolved;
}

/**
 * Applies the profile's `theme` as CSS variables on `<html>`, after module theme
 * overrides so the profile wins, and restores originals on change or unmount.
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
