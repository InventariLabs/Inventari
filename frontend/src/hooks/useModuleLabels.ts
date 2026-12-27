import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import type { ModuleInfo } from "@/types";

export interface ModuleLabels {
  name: string;
  description: string;
}

/**
 * Module names and descriptions from `modules.<name>.*` in the `modules`
 * namespace (docs/MODULE_NAMES.md); the manifest's are a fallback for community
 * modules. Returns a resolver, so it can be called per list item. In core because
 * core screens may not import the settings module.
 */
export function useModuleLabels() {
  const { t } = useTranslation("modules");
  return useCallback(
    (
      mod: Pick<ModuleInfo, "name" | "display_name" | "description">,
    ): ModuleLabels => ({
      name: t(`modules.${mod.name}.name`, { defaultValue: mod.display_name }),
      description: t(`modules.${mod.name}.description`, {
        defaultValue: mod.description,
      }),
    }),
    [t],
  );
}
