import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "@/lib/api/client";
import { queryKeys } from "@/hooks/queries/keys";

/** A catalogue entry: the key and the translation key that labels it. */
type ListedPermission = { key: string; label_key: string };

/**
 * How a permission reads on this screen: this module's own wording first, then
 * the catalogue's label (the one the roles editor shows), then the raw key,
 * named as such.
 */
export function usePermissionLabel(
  catalog: ListedPermission[] | undefined,
): (permission: string) => string {
  const { t } = useTranslation("api_keys");
  return useCallback(
    (permission: string) => {
      const entry = catalog?.find((option) => option.key === permission);
      const fallback = entry
        ? t(entry.label_key, {
            defaultValue: t("capabilities.unknown", { key: permission }),
          })
        : t("capabilities.unknown", { key: permission });
      return t(`capabilities.permissions.${permission.replace(/:/g, "_")}`, {
        defaultValue: fallback,
      });
    },
    [catalog, t],
  );
}

/**
 * The same label for screens outside the key module, such as the audit log.
 * Null for a permission the catalogue does not list.
 *
 * The core catalogue is asked for whole (`all_modules`), so a key's history
 * reads the same whichever modules are switched on. Read only while `enabled`.
 */
export function useListedPermissionLabel(
  enabled: boolean,
): (permission: string) => string | null {
  const { data } = useQuery({
    queryKey: queryKeys.roles.permissionCatalogAll,
    queryFn: async () => {
      const { data: catalog } = await api.get<{
        system: ListedPermission[];
        modules: Array<{ permissions: ListedPermission[] }>;
      }>("/roles/permission-catalog", { params: { all_modules: true } });
      return [
        ...catalog.system,
        ...catalog.modules.flatMap((group) => group.permissions),
      ];
    },
    enabled,
    staleTime: 5 * 60_000,
  });
  const label = usePermissionLabel(data);
  return useCallback(
    (permission: string) =>
      data?.some((option) => option.key === permission)
        ? label(permission)
        : null,
    [data, label],
  );
}
