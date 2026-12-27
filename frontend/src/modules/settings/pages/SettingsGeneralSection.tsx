import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import ModuleDataVisibilitySettings from "../components/ModuleDataVisibilitySettings";
import OrganizationSettings from "../components/OrganizationSettings";
import PermanentDeleteSettings from "../components/PermanentDeleteSettings";
import SettingsDataTab from "../components/SettingsDataTab";
import { useOrganization } from "../hooks/useOrganization";

/**
 * General settings, rendered at /settings (index): the organization's profile
 * and app-level data settings.
 */
export default function SettingsGeneralSection() {
  const { t } = useTranslation("common");
  const { setHeader } = useModulePageHeader();
  const { hash, key } = useLocation();
  const { data: org, isError, errorUpdateCount } = useOrganization();
  // The card below reports the failure and offers the retry, so the switches
  // stay away. `unread` keeps them away while that retry is in flight, when the
  // query is pending rather than in error.
  const unread = !org && errorUpdateCount > 0;
  const orgUnavailable = isError || unread;

  // The targets of these links (from lists that hide module-owned data, the
  // sidebar's "People" entry, the archive of equipment) sit below the fold.
  useEffect(() => {
    if (
      hash !== "#module-data" &&
      hash !== "#people" &&
      hash !== "#permanent-delete"
    )
      return;
    document
      .getElementById(hash.slice(1))
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
    // `key` is new on every click, so choosing the entry again scrolls again.
  }, [hash, key]);

  useEffect(() => {
    setHeader({
      title: t("settings.tabs.general"),
      subtitle: t("settings.subtitle"),
    });
  }, [t, setHeader]);

  return (
    <div className="space-y-4 md:space-y-6 pb-32 animate-in fade-in slide-in-from-bottom-2 duration-300">
      <OrganizationSettings />
      {!orgUnavailable && (
        <>
          <ModuleDataVisibilitySettings />
          <PermanentDeleteSettings />
        </>
      )}
      <SettingsDataTab />
    </div>
  );
}
