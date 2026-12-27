import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { MakerSettingsPanel } from "@/modules/maker/components/MakerSettingsPanel";

/**
 * Maker settings, under the module's own Settings tab beside the screens they
 * change; the organization settings list the same page.
 */
export default function MakerSettingsPage() {
  const { t } = useTranslation("maker");
  const { setHeader } = useModulePageHeader();

  useEffect(() => {
    setHeader({
      title: t("settings.title"),
      subtitle: t("settings.subtitle"),
    });
  }, [t, setHeader]);

  return (
    <div className="space-y-4 md:space-y-6">
      <MakerSettingsPanel />
    </div>
  );
}
