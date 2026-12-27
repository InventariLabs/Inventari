import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Card } from "@/components/ui/Card";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { Checkbox } from "@/components/ui/Checkbox";
import { useHasPermission } from "@/hooks/useHasPermission";
import {
  useOrganization,
  useUpdateOrganization,
} from "@/modules/settings/hooks/useOrganization";

/**
 * Org-level switch for mixing vertical-module data into the general lists.
 *
 * Off by default. Turning it on is also the only way to reach data of a module
 * switched off: the claim on a `context_tag` outlives the module that made it.
 *
 * The switch saves on click, below a form that saves on a button, so a line
 * under the description says so.
 */
export default function ModuleDataVisibilitySettings() {
  const { t } = useTranslation("common");
  const {
    data: org,
    isError: orgFailed,
    error: orgError,
    refetch: refetchOrg,
  } = useOrganization();
  const updateOrg = useUpdateOrganization();
  // `PUT /organizations` is admin-only. A member still sees the switch, because
  // it explains what the lists show, with a note on who may change it.
  const isAdmin = useHasPermission("admin:access");

  const current = org?.settings?.show_module_data === true;

  const handleChange = (checked: boolean) => {
    updateOrg.mutate(
      {
        settings: {
          ...(org?.settings ?? {}),
          show_module_data: checked,
        },
      },
      { onSuccess: () => toast.success(t("messages.saved")) },
    );
  };

  // Without the organization the switch would read "off", and flipping it would
  // write over the real settings.
  if (orgFailed) {
    return (
      <Card id="module-data" className="p-4">
        <InlineQueryError error={orgError} onRetry={() => void refetchOrg()} />
      </Card>
    );
  }

  return (
    // The id is the target of the "/settings#module-data" link in the
    // hidden-data empty states. The whole row is the label, because a 20x20
    // square is a target a thumb misses.
    <Card id="module-data" className="p-0">
      <label className="flex items-center justify-between gap-4 p-4 cursor-pointer">
        <div className="min-w-0">
          <p className="text-sm font-medium text-on">
            {t("settings.organization.moduleData.title")}
          </p>
          <p className="text-xs text-on-muted mt-0.5">
            {t("settings.organization.moduleData.description")}
          </p>
          <p className="text-xs text-on-muted mt-1">
            {t("settings.organization.moduleData.instantSave")}
          </p>
          {!isAdmin && (
            <p className="text-xs text-on-muted mt-1 italic">
              {t("settings.access.adminOnlyHint")}
            </p>
          )}
        </div>
        <Checkbox
          data-testid="module-data-toggle"
          className="h-6 w-6 shrink-0 md:h-5 md:w-5"
          checked={current}
          disabled={updateOrg.isPending || !isAdmin}
          aria-label={t("settings.organization.moduleData.label")}
          onChange={(e) => handleChange(e.target.checked)}
        />
      </label>
    </Card>
  );
}
