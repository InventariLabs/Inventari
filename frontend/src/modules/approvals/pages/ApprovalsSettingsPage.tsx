import { useTranslation } from "react-i18next";

import { ModuleSettingsScreen } from "@/modules/shared/components/ModuleSettingsScreen";

/** The module's settings, reached from the last entry of its nav bar. */
export default function ApprovalsSettingsPage() {
  const { t } = useTranslation("approvals");
  return (
    <ModuleSettingsScreen
      moduleName="approvals"
      title={t("settings.title")}
      subtitle={t("settings.subtitle")}
    />
  );
}
