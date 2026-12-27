import { useTranslation } from "react-i18next";
import { QueryFailure } from "@/components/ui/QueryResult";
import { SettingsSectionHeader } from "./SettingsSectionHeader";
import { ModuleSettingsForm } from "@/modules/settings/components/ModuleSettingsForm";
import { useModuleSettings } from "@/modules/settings/hooks/useModuleSettings";
import { useHasPermission } from "@/hooks/useHasPermission";

/**
 * The module's own options from its settings schema, today the over-receipt
 * tolerance.
 *
 * Reading them is an administrator's right, unlike the rest of the screen: for
 * anyone else the section is absent and the query is never sent. No schema
 * renders nothing too. A failed load says so and offers a retry, unless the
 * page around it already does.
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
