import { useTranslation } from "react-i18next";
import { CloudOff, RefreshCw } from "lucide-react";
import { Button } from "./ui/Button";
import { useAuthStore } from "@/store/authStore";

/**
 * Replaces a protected screen when `/auth/me` got no answer. That is not "signed
 * out": the sign-in form would fail the same way, so keep route and token and
 * offer a retry.
 */
export default function BackendUnavailable() {
  const { t } = useTranslation("common");
  const checkAuth = useAuthStore((s) => s.checkAuth);
  const isLoading = useAuthStore((s) => s.isLoading);

  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center min-h-dvh p-8 text-center bg-surface"
    >
      <div className="w-16 h-16 bg-amber-100 text-on-warning dark:bg-amber-900/30 dark:text-amber-300 rounded-full flex items-center justify-center mb-4 md:mb-6">
        <CloudOff className="w-9 h-9" />
      </div>
      <h1 className="text-lg md:text-2xl font-semibold text-on mb-2">
        {t("errors.backendUnavailableTitle")}
      </h1>
      <p className="text-on-secondary mb-5 md:mb-8 max-w-md">
        {t("errors.backendUnavailableBody")}
      </p>
      <Button onClick={() => checkAuth()} isLoading={isLoading}>
        <RefreshCw size={18} className="mr-2" />
        {t("actions.retry")}
      </Button>
    </div>
  );
}
