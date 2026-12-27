import { Suspense, lazy } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { ModulesProvider } from "./contexts/ModulesContext";
import AppToaster from "./components/AppToaster";
import ManualCopyHost from "./components/ManualCopyHost";
import ErrorBoundary from "./components/ErrorBoundary";
import LoadingSpinner from "./components/LoadingSpinner";
import { queryClient } from "./lib/queryClient";
import { loadModuleCatalogs } from "./i18n/config";
import { publicPageAt } from "./publicRoutes";

// The choice is made here, not by the router, because it decides what gets
// downloaded: a visitor to a page without an account must not be handed `App`.
// Both are lazy so the bundler keeps them apart.
const publicPage = publicPageAt(window.location.pathname);
const App = lazy(() => import("./App"));
// A public page is a module's, so it reads that one catalog beside the core's.
const PublicApp = lazy(async () => {
  const [tree, translated] = await Promise.all([
    import("./PublicApp"),
    loadModuleCatalogs(publicPage ? [publicPage.module] : []),
  ]);
  // Worded as the browser words a lost chunk, so the error screen offers a
  // reload instead of a page of keys.
  if (!translated) {
    throw new TypeError("Failed to fetch dynamically imported module");
  }
  return tree;
});

/**
 * Everything the page draws, under the root `main.tsx` creates.
 *
 * Not inline in `main.tsx`: a module that declares a component (the lazy trees
 * above count) accepts its own hot updates and is run again. Here that
 * re-renders the tree; in `main.tsx` it would create a second root on the same
 * container.
 */
export default function Root() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        {/* No router here: each tree mounts its own data router, the only kind
            that arms a route's `errorElement`. */}
        <Suspense fallback={<LoadingSpinner fullScreen />}>
          {publicPage ? (
            <PublicApp />
          ) : (
            <ModulesProvider>
              <App />
            </ModulesProvider>
          )}
        </Suspense>
        <AppToaster />
        <ManualCopyHost />
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
