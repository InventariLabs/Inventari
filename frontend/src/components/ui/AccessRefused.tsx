import { useTranslation } from "react-i18next";
import { Lock } from "lucide-react";

import { EmptyState } from "@/components/ui/EmptyState";
import { makeTDynamic } from "@/lib/i18nHelpers";

/** Keys for a permission's name as the roles screen gives it: core's first, then the module's. */
function permissionLabelKeys(permission: string): string[] {
  // Core's catalogue calls the places "storages"; the key says "locations".
  const core = permission.replace(/^locations:/, "storages:");
  const [module, ...action] = permission.split(":");
  return [
    `permissions:system.${core.replace(/:/g, "_")}`,
    `${module}:permissions.${action.join("_")}`,
  ];
}

interface AccessRefusedProps {
  /** The key the screen asks for (`"rentals:read"`), named to the reader. */
  permission: string;
  /** i18n key naming the permission, when it is not under the usual address. */
  permissionLabel?: string;
}

/**
 * A whole screen's refusal: replaces the page and names the missing permission as
 * the roles screen does.
 */
export function AccessRefused({
  permission,
  permissionLabel,
}: AccessRefusedProps) {
  const { t, i18n } = useTranslation("common");
  const tDyn = makeTDynamic(t);
  const labelKey =
    permissionLabel ??
    permissionLabelKeys(permission).find((key) => i18n.exists(key));

  return (
    <EmptyState
      icon={Lock}
      title={t("access.denied")}
      description={t("access.needsPermission", {
        permission: labelKey ? tDyn(labelKey) : permission,
      })}
    />
  );
}
