import { useEffect } from "react";
import { DatabaseBackup, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryResult } from "@/components/ui/QueryResult";
import { useInitStatus } from "@/hooks/useInitStatus";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { BACKUP_GUIDE_URL } from "@/lib/userGuide";
import { PageActions } from "@/module-sdk";
import { useAuthStore } from "@/store/authStore";
import { BackupsOverview } from "../components/BackupsOverview";
import { OutLink } from "../components/OutLink";
import { isBackingUp, useBackups, useOrderBackup } from "../hooks/useBackups";

/**
 * The installation's backups, rendered at /settings/backups.
 *
 * They hold every organization here, so they are the superuser's. The screen
 * orders a backup but never puts one back: that is done on the server, where it
 * can be done when the application itself does not start.
 */
export default function SettingsBackupsSection() {
  const { t } = useTranslation("common");
  const { setHeader } = useModulePageHeader();
  const canManage = useAuthStore((state) => state.user?.is_superuser === true);
  const isDemo = useInitStatus().data?.is_demo === true;
  const query = useBackups(canManage && !isDemo);
  const { mutate: order, isPending } = useOrderBackup();

  const backups = query.data;
  const canOrder = backups?.is_responding === true;
  const isBusy = isPending || (backups !== undefined && isBackingUp(backups));

  useEffect(() => {
    setHeader({
      title: t("settings.tabs.backups"),
      subtitle: t("settings.backups.subtitle"),
      actions: backups?.is_set_up ? (
        <PageActions
          actions={[
            {
              id: "back-up-now",
              label: t("settings.backups.order"),
              role: "next",
              isLoading: isBusy,
              disabled: !canOrder,
              onSelect: () => order(),
            },
          ]}
        />
      ) : undefined,
    });
    return () => setHeader({});
  }, [t, setHeader, backups?.is_set_up, canOrder, isBusy, order]);

  if (!canManage || isDemo) {
    return (
      <EmptyState
        icon={Lock}
        title={t("access.denied")}
        description={
          isDemo ? t("settings.backups.demo") : t("settings.signIn.ownerOnly")
        }
      />
    );
  }

  return (
    <QueryResult query={query}>
      {(shown) =>
        shown.is_set_up ? (
          <BackupsOverview backups={shown} />
        ) : (
          <EmptyState
            icon={DatabaseBackup}
            title={t("settings.backups.notSetUp")}
            description={t("settings.backups.notSetUpHint")}
            primaryAction={
              <OutLink href={BACKUP_GUIDE_URL}>
                {t("settings.backups.guide")}
              </OutLink>
            }
          />
        )
      }
    </QueryResult>
  );
}
