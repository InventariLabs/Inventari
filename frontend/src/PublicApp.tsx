import { Suspense, lazy, useMemo, type ComponentType } from "react";
import {
  createBrowserRouter,
  createMemoryRouter,
  RouterProvider,
} from "react-router-dom";

import { useTranslation } from "react-i18next";

import { useDocumentLanguage } from "@/hooks/useDocumentLanguage";
import { useNativeValidationMessages } from "@/hooks/useNativeValidationMessages";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import LoadingSpinner from "@/components/LoadingSpinner";
import ErrorPage from "@/pages/ErrorPage";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { PUBLIC_PAGES } from "@/publicRoutes";

/**
 * A module's page. The tab title is set here from the declaration, in the
 * page's language, so every public page has one.
 */
function PublicRoute({
  module,
  titleKey,
  Page,
}: {
  module: string;
  titleKey: string;
  Page: ComponentType;
}) {
  const { t } = useTranslation(module);
  useDocumentTitle(makeTDynamic(t)(titleKey));
  return <Page />;
}

const ROUTES = PUBLIC_PAGES.map(({ path, module, titleKey, page }) => ({
  path,
  element: (
    <PublicRoute module={module} titleKey={titleKey} Page={lazy(page)} />
  ),
  errorElement: <ErrorPage />,
}));

/**
 * Everything reachable without an account, and nothing else.
 *
 * These pages stay out of `App`: a visitor following a link in an email must
 * not download every module, its API client and its translations, code they
 * have no account to use. `Root.tsx` picks between the trees before importing
 * either, so they never share a bundle.
 *
 * There is no catch-all on purpose: `publicPageAt` admits only addresses this
 * file serves, and anything else, a mistyped `/public/…` included, goes to
 * `App` and its 404. It mounts a data router because `errorElement` works only
 * there.
 */
export default function PublicApp({
  initialEntries,
}: {
  /**
   * Where the route tree starts. Only tests pass it: a data router reads the
   * browser's address, which a test cannot write.
   */
  initialEntries?: string[];
} = {}) {
  useDocumentLanguage();
  useNativeValidationMessages();
  const router = useMemo(
    () =>
      initialEntries
        ? createMemoryRouter(ROUTES, { initialEntries })
        : createBrowserRouter(ROUTES),
    [initialEntries],
  );

  return (
    <Suspense fallback={<LoadingSpinner fullScreen />}>
      <RouterProvider router={router} />
    </Suspense>
  );
}
