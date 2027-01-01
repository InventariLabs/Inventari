import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useModules } from "@/contexts/ModulesContext";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { moduleRegistry } from "@/lib/moduleRegistry";

/**
 * What the menus call the screen at `path`: its menu item in any enabled module,
 * or the module's own name when that module has one screen and so no menu.
 * Undefined for a path no menu names, such as a single record's page. A page
 * that knows the name itself passes it as `ownName`, which wins.
 */
export function useLevelName(
  path: string | undefined,
  ownName?: string,
): string | undefined {
  const { t } = useTranslation("common");
  const { enabledModules } = useModules();
  // A module registers when its code arrives, which can be after this renders.
  const name = useSyncExternalStore(moduleRegistry.subscribe, () =>
    path ? nameKey(path.split(/[?#]/)[0], enabledModules) : undefined,
  );
  return ownName ?? (name && makeTDynamic(t)(name));
}

function nameKey(
  pathname: string,
  enabledModules: string[],
): string | undefined {
  for (const name of enabledModules) {
    const module = moduleRegistry.getModule(name);
    const items = module?.moduleNav?.items ?? [];
    const item = items.find((candidate) => candidate.path === pathname);
    if (!item) continue;
    const renamed = moduleRegistry
      .getNavOverrides(enabledModules)
      .find((override) => override.targetPath === pathname)?.labelKey;
    const ownName = items.length === 1 && module?.launcher?.displayName;
    return renamed ?? (ownName || item.labelKey);
  }
  return undefined;
}
