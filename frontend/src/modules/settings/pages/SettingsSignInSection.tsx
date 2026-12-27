import { useEffect } from "react";
import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryResult } from "@/components/ui/QueryResult";
import { useInitStatus } from "@/hooks/useInitStatus";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { PageSaveProvider, SettingsSaveBar } from "@/module-sdk";
import { useAuthStore } from "@/store/authStore";
import SignInProviderForm from "../components/SignInProviderForm";
import { useSignInProvider } from "../hooks/useSignInProvider";

/**
 * The installation's sign-in provider, rendered at /settings/sign-in.
 *
 * It decides who can sign in to every organization here, so it answers to the
 * superuser rather than to a permission an organization can grant.
 */
export default function SettingsSignInSection() {
  const { t } = useTranslation("common");
  const { setHeader } = useModulePageHeader();
  const allowed = useAuthStore((state) => state.user?.is_superuser === true);
  const isDemo = useInitStatus().data?.is_demo === true;
  const provider = useSignInProvider(allowed && !isDemo);

  useEffect(() => {
    setHeader({
      title: t("settings.tabs.signIn"),
      subtitle: t("settings.signIn.subtitle"),
    });
    return () => setHeader({});
  }, [t, setHeader]);

  if (!allowed || isDemo) {
    return (
      <EmptyState
        icon={Lock}
        title={t("access.denied")}
        description={
          isDemo ? t("settings.signIn.demo") : t("settings.signIn.ownerOnly")
        }
      />
    );
  }

  return (
    <PageSaveProvider>
      <div className="space-y-6">
        <QueryResult query={provider}>
          {(saved) => <SignInProviderForm saved={saved} />}
        </QueryResult>
        <SettingsSaveBar
          guardLabel={t("settings.tabs.signIn")}
          failureMessage={t("settings.signIn.saveFailed")}
          successMessage={t("settings.signIn.saved")}
        />
      </div>
    </PageSaveProvider>
  );
}
