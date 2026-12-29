import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useModules } from "@/contexts/ModulesContext";
import LoadingSpinner from "@/components/LoadingSpinner";
import { PageContainer } from "@/components/ui/PageContainer";
import { Button } from "@/components/ui/Button";

/**
 * Blocks the launcher grid and App Store in single-module view, pointing to the
 * way back, so activations do not silently end focus: a member leaves their own
 * choice here, the organization's is left in settings. While focus is pending it
 * waits, and on failure offers retry and settings rather than guessing "not
 * focused".
 */
export function FocusLockGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation("common");
  const {
    focusModule,
    focusIsPersonal,
    focusStatus = "ready",
    refreshFocus,
    personal,
  } = useModules();

  if (focusStatus === "loading") return <LoadingSpinner fullScreen />;

  if (focusStatus === "failed") {
    return (
      <PageContainer className="py-12 space-y-3 text-center">
        <h1 className="text-xl font-semibold text-on">
          {t("focusLock.unknownTitle")}
        </h1>
        <p className="text-sm text-on-muted">{t("focusLock.unknownBody")}</p>
        <div className="flex items-center justify-center gap-4">
          {refreshFocus && (
            <Button variant="secondary" onClick={() => void refreshFocus()}>
              {t("focusLock.retry")}
            </Button>
          )}
          <Link
            to="/settings/my-modules"
            className="text-sm font-medium text-on-primary hover:underline"
          >
            {t("focusLock.exit")}
          </Link>
        </div>
      </PageContainer>
    );
  }

  if (!focusModule) return <>{children}</>;

  return (
    <PageContainer className="py-12 space-y-3 text-center">
      <h1 className="text-xl font-semibold text-on">{t("focusLock.title")}</h1>
      <p className="text-sm text-on-muted">
        {focusIsPersonal ? t("focusLock.personalBody") : t("focusLock.body")}
      </p>
      {focusIsPersonal ? (
        <Button
          onClick={() => personal?.choose(null)}
          isLoading={personal?.saving}
        >
          {t("focusLock.showAll")}
        </Button>
      ) : (
        <Link
          to="/settings/my-modules"
          className="inline-block text-sm font-medium text-on-primary hover:underline"
        >
          {t("focusLock.exit")}
        </Link>
      )}
    </PageContainer>
  );
}
