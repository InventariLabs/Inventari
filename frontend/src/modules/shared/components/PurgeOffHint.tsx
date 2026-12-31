import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { resolveAllowPermanentDelete, useHasPermission } from "@/module-sdk";
import { useOrganization } from "@/modules/settings/hooks/useOrganization";

/**
 * Says on an archive that permanent deletion is switched off, and where to
 * switch it on. Shown on the product and the equipment archive, once the
 * organization has loaded and only while the switch is off.
 *
 * The switch saves only for an administrator, so only one gets the link; anyone
 * else reads who can turn it on.
 */
export function PurgeOffHint() {
  const { t } = useTranslation("common");
  const { data: org } = useOrganization();
  const isAdmin = useHasPermission("admin:access");
  if (!org || resolveAllowPermanentDelete(org)) return null;
  return (
    <p className="mb-3 text-xs text-on-muted" data-testid="archived-purge-hint">
      {t("access.purgeOff")}{" "}
      {isAdmin ? (
        <Link
          to="/settings#permanent-delete"
          className="text-on-primary underline underline-offset-2"
        >
          {t("access.purgeOffLink")}
        </Link>
      ) : (
        t("access.hiddenRecordsAdminOnly")
      )}
    </p>
  );
}
