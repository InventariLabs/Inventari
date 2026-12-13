import { useTranslation } from "react-i18next";
import { QueryFailure } from "@/components/ui/QueryResult";
import { SettingsSectionHeader } from "./SettingsSectionHeader";
import { ModuleSettingsForm } from "@/modules/settings/components/ModuleSettingsForm";
import { useModuleSettings } from "@/modules/settings/hooks/useModuleSettings";
import { useHasPermission } from "@/hooks/useHasPermission";

/**
 * The module's own options — what the settings schema declares, today the
 * over-receipt tolerance — as the first section of the Settings screen.
 *
 * Reading them is an administrator's right, and the rest of the screen is
 * not: for anyone else the section is simply absent, and the query is never
 * sent, rather than answered with a refusal nobody asked to see. A module
 * with no schema renders nothing as well; options that fail to load say so
 * and offer a retry, unless the page around them already does.
 */
export function ReceivingSettingsSection({
  quietOnFailure = false,
}: {
  quietOnFailure?: boolean;
}) {
  const { t } = useTranslation("warehouse");
  const isAdmin = useHasPermission("admin:access");
  const { data, isError, error, refetch } = useModuleSettings(
    isAdmin ? "warehouse" : undefined,
  );

  const failed = isError && !data;
  if (!isAdmin || (failed && quietOnFailure)) return null;
  if (!failed && !data?.settings_schema) return null;

  return (
    <section>
      <SettingsSectionHeader
        title={t("settings.receivingTitle")}
        hint={t("settings.receivingHint")}
      />
      {data?.settings_schema ? (
        <ModuleSettingsForm
          moduleName="warehouse"
          schema={data.settings_schema}
          initialValues={data.settings}
        />
      ) : (
        <QueryFailure error={error} onRetry={() => void refetch()} />
      )}
    </section>
  );
}
