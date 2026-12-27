import { Suspense, lazy } from "react";
import { Navigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useModules } from "@/contexts/ModulesContext";
import { moduleRegistry, resolveModuleTarget } from "@/lib/moduleRegistry";
import { FocusLockGate } from "@/components/FocusLockGate";
import LoadingSpinner from "@/components/LoadingSpinner";

const LauncherPage = lazy(
  () => import("@/modules/launcher/components/Launcher"),
);

/** The Launcher grid: the root fallback and `/launcher`, which keeps it reachable in focus mode. */
export function LauncherRoute() {
  // The title is set here: the page would have to reach Core's hook through the
  // module SDK, weighing down the launcher's first screen.
  const { t } = useTranslation("launcher");
  useDocumentTitle(t("launcher.title"));
  return (
    <Suspense fallback={<LoadingSpinner fullScreen />}>
      <FocusLockGate>
        <LauncherPage />
      </FocusLockGate>
    </Suspense>
  );
}

/**
 * `/` goes to the focused module in focus mode, else the Launcher, whatever the
 * profile. While focus is pending, `LauncherRoute`'s gate shows the spinner, so
 * the grid does not flash.
 */
export function RootRedirect() {
  const { enabledModules, focusModule } = useModules();

  // A target resolving back to `/` or a disabled module (no routes) falls
  // through, to avoid a loop.
  if (focusModule && enabledModules.includes(focusModule)) {
    const focused = moduleRegistry.getModule(focusModule);
    const target = focused ? resolveModuleTarget(focused) : null;
    if (target && target !== "/") {
      return <Navigate to={target} replace />;
    }
  }
  return <LauncherRoute />;
}
