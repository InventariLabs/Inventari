import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { POApprovalSettings } from "../components/POApprovalSettings";

export default function POSettingsPage() {
  const { t } = useTranslation("purchase_orders");
  const { setHeader } = useModulePageHeader();

  useEffect(() => {
    setHeader({
      title: t("settings.pageTitle"),
      subtitle: t("settings.pageSubtitle"),
    });
  }, [t, setHeader]);

  return (
    <div className="space-y-4 md:space-y-6">
      <POApprovalSettings />
    </div>
  );
}
