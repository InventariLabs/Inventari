import { useTranslation } from "react-i18next";
import { ModuleSettingsScreen } from "@/modules/shared/components/ModuleSettingsScreen";

/** The module's warning windows, reachable from inside the module. */
export default function EquipmentSettingsPage() {
  const { t } = useTranslation("equipment");
  return (
    <ModuleSettingsScreen
      moduleName="equipment"
      title={t("settings.module_title")}
      subtitle={t("settings.module_subtitle")}
    />
  );
}
