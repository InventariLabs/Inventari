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
 * General settings section rendered at /settings (index).
 * Combines organization profile management with app-level data settings.
 * The module set (product profile) switch lives in its own admin-only
 * section at /settings/my-modules.
 */
export default function SettingsGeneralSection() {
  const { t } = useTranslation("common");
  const { setHeader } = useModulePageHeader();
  const { hash, key } = useLocation();
  const { data: org, isError, errorUpdateCount } = useOrganization();
  // With the organization unread, or a later read failed over the copy, the
  // card below says so once and offers the retry; the switches would only
  // repeat it. `unread` keeps them away while that retry is in flight, when
  // the query is pending rather than in error.
  const unread = !org && errorUpdateCount > 0;
  const orgUnavailable = isError || unread;

  // The screens that keep module-owned data out of their lists deep-link
  // here: "/settings#module-data" must land on the switch, not on the top of
  // a page where it sits below the fold. The sidebar's "People" entry is the
  // same kind of link, to the members and invitations, and the archive of
  // equipment points at the permanent-deletion switch the same way.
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
