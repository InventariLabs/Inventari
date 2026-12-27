import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import type { ProductProfile } from "@/types";

export interface ProfileLabels {
  name: string;
  description: string;
}

/**
 * Resolves the user-visible workspace-mode name and description.
 *
 * They come from `profiles.<id>.name` / `.description` in the `common`
 * namespace (docs/MODULE_NAMES.md § "Workspace mode names"). The registry's
 * `name` / `description` are only a fallback for profiles outside this
 * distribution.
 *
 * Returns a resolver, so it can be called per item inside a list render.
 */
export function useProfileLabels() {
  const { t } = useTranslation("common");
  return useCallback(
    (
      profile: Pick<ProductProfile, "id" | "name" | "description">,
    ): ProfileLabels => ({
      name: t(`profiles.${profile.id}.name`, { defaultValue: profile.name }),
      description: t(`profiles.${profile.id}.description`, {
        defaultValue: profile.description,
      }),
    }),
    [t],
  );
}
