import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { WorkspaceModeSettings } from "../components/WorkspaceModeSettings";
import { FocusModeSettings } from "../components/FocusModeSettings";

/**
 * "Workspace mode" settings, rendered at /settings/my-modules (admin-only).
 *
 * Which modules the workspace shows: the set a profile switches on, and the
 * "show only <module>" toggles.
 */
export default function SettingsMyModulesSection() {
  const { t } = useTranslation("common");
  const { setHeader } = useModulePageHeader();

  useEffect(() => {
    setHeader({
      title: t("settings.tabs.myModules"),
      subtitle: t("settings.myModules.subtitle"),
    });
  }, [t, setHeader]);

  return (
    <div className="space-y-4 md:space-y-6 pb-32 animate-in fade-in slide-in-from-bottom-2 duration-300">
      <WorkspaceModeSettings />
      <FocusModeSettings />
    </div>
  );
}
