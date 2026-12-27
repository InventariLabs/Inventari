import type { FrontendModule } from "@/lib/moduleRegistry";
import type { LauncherCategory, ProductProfile } from "@/types";

const DEFAULT_CATEGORY: LauncherCategory = "business";

/**
 * The launcher section of a module: the active profile's `launcher_categories`
 * override, then the module's own `launcher.category`, then "business". The profile
 * wins, so switching the workspace mode regroups the launcher.
 */
export function resolveProfileCategory(
  mod: FrontendModule,
  profile: ProductProfile | null,
): LauncherCategory {
  const override = profile?.launcher_categories?.[mod.name];
  if (override) return override;
  const own = mod.launcher?.category;
  if (own) return own;
  return DEFAULT_CATEGORY;
}

export function resolveProfileCategories(
  mods: FrontendModule[],
  profile: ProductProfile | null,
): Record<string, LauncherCategory> {
  const result: Record<string, LauncherCategory> = {};
  for (const mod of mods) {
    result[mod.name] = resolveProfileCategory(mod, profile);
  }
  return result;
}
