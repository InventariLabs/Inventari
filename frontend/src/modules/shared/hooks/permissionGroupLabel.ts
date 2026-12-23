import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useModuleLabels } from "@/module-sdk";
import type { PermissionGroup } from "@/modules/shared/lib/permissionGroups";

/** What a run of permissions is called: its module's name, or "General". */
export function usePermissionGroupLabel(): (group: PermissionGroup) => string {
  const { t } = useTranslation("common");
  const moduleLabels = useModuleLabels();
  return useCallback(
    (group) =>
      group.module
        ? moduleLabels({
            name: group.module,
            display_name: group.displayName ?? group.module,
            description: "",
          }).name
        : t("settings.rbac.systemGroup"),
    [moduleLabels, t],
  );
}
