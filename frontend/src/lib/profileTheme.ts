/**
 * Profile palettes declare light-mode ramps. Applied inline on `<html>` they
 * beat the `.dark` token overrides in index.css, so a profile's text step 700
 * on surface-card would keep its light-mode contrast in dark mode. In dark
 * mode the tint steps are therefore remapped the way index.css remaps the
 * default palette: low tints take the ramp's dark end, and the text step 700
 * takes 400 (hue-safe — in the blue ramp 400 gives ≈ 5.9:1 on surface-card,
 * where 500 would give ≈ 4.0:1, below WCAG AA). Steps without a counterpart
 * in the profile's own ramp pass through unchanged.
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
      // A partial ramp is the dangerous case: keeping the light value for a
      // tint step paints a near-white blob on a dark surface — a filled Select
      // trigger uses `bg-primary-50`, and is what that looks like.
      // Dropping the override instead lets the `.dark` block in index.css
      // supply its own dark tint for that step.
      if (replacement === undefined) return;
      resolved[varName] = replacement;
      return;
    }
    resolved[varName] = value;
  });
  // Brand text (`text-on-primary`) takes the ramp's light 300, read from the
  // profile's own declaration before the remap: the remapped 700 (its 400)
  // is only 4.1:1 on surface-raised. The default dark value is a teal that
  // would clash with the profile's hue. Without a 300 it falls back to the
  // remapped 700.
  const brandText =
    theme["--color-primary-300"] ?? resolved["--color-primary-700"];
  if (brandText !== undefined) resolved["--on-primary"] = brandText;
  return resolved;
}
