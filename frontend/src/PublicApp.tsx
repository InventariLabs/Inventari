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
 * A module's page, named in the tab in the language it speaks. Here and not in
 * the page: the declaration says the title, so every public page has one.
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
 * These pages stay out of `App`: reaching one must not load the whole
 * application, with the modules, their API clients and their translations. An
 * employee clicking a link in an email to tick off ten pieces of equipment
 * would otherwise download the warehouse, the recipes and the approvals engine
 * — code they have no account to use and, for the data behind it, no right to
 * see.
 *
 * `Root.tsx` picks between this tree and `App` from `window.location` before
 * either is imported, so the two never share a bundle. There is no catch-all
 * here on purpose: `publicPageAt` admits only addresses this file serves, and
 * anything else — including a mistyped `/public/…` — goes to `App` and its
 * own 404.
 *
 * Like `App`, this tree mounts a data router: `errorElement` is armed only
 * there, and a visitor whose route breaks owes the same explanation as
 * anyone else.
 */
export default function PublicApp({
  initialEntries,
}: {
  /**
   * Where the route tree starts. A data router reads the address the browser
   * is already at, so the application never passes this — it exists for
   * tests, which have no address to be at and cannot write one either.
   */
  initialEntries?: string[];
} = {}) {
  // A public page speaks the language of its address or the browser, and the
  // document has to say so (see the hook).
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
