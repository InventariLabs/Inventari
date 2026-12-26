import {
  createBrowserRouter,
  createMemoryRouter,
  createRoutesFromElements,
  RouterProvider,
  Route,
  Navigate,
  useLocation,
  useOutletContext,
  type RouteObject,
} from "react-router-dom";
import {
  Fragment,
  useEffect,
  Suspense,
  lazy,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useDocumentLanguage } from "./hooks/useDocumentLanguage";
import { useNativeValidationMessages } from "./hooks/useNativeValidationMessages";
import { useAuthStore } from "./store/authStore";
import { useModules } from "./contexts/ModulesContext";
import { holdsPermission } from "./hooks/useHasPermission";
import { useModulePageHeader } from "./hooks/useModulePageHeader";
import { AccessRefused } from "./components/ui/AccessRefused";
import { loadModuleCatalogs } from "./i18n/config";
import { FocusLockGate } from "./components/FocusLockGate";
import { SignInRefusal } from "./components/signIn/SignInRefusal";
import {
  moduleRegistry,
  type FrontendModule,
  type ModuleRoute,
  type SettingsSection,
} from "./lib/moduleRegistry";
import {
  LEGACY_REDIRECTS,
  LEGACY_SETTINGS_REDIRECTS,
  LegacyRedirectTo,
} from "./lib/legacyRedirects";
import { registerModules } from "./lib/moduleRegistry/moduleLoaders";
import { shellRoutes } from "./lib/moduleRegistry/shellRoutes";
import { RootRedirect, LauncherRoute } from "./components/RootRedirect";
import BackendUnavailable from "./components/BackendUnavailable";
import ModulesUnavailable from "./components/ModulesUnavailable";

// Shared Pages - Lazy Loaded
const LoginPage = lazy(() => import("./pages/LoginPage"));
const ForgotPasswordPage = lazy(() => import("./pages/ForgotPasswordPage"));
const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage"));
const RegisterPage = lazy(() => import("./pages/RegisterPage"));
const PrivacyPage = lazy(() => import("./pages/PrivacyPage"));
const JoinOrganizationPage = lazy(
  () => import("./modules/settings/pages/JoinOrganizationPage"),
);
const OnboardingPage = lazy(
  () => import("./modules/onboarding/pages/OnboardingPage"),
);
// ErrorPage is not lazy on purpose: it is the route tree's `errorElement`, and
// an error screen that has to download before it can say anything is an error
// screen that may never arrive.
import ErrorPage from "./pages/ErrorPage";
const NotFoundPage = lazy(() => import("./pages/NotFoundPage"));

// App Store
const AppStore = lazy(() => import("./modules/settings/components/AppStore"));

// Settings Shell + sub-sections
const SettingsShell = lazy(() => import("./components/SettingsShell"));
const SettingsGeneralSection = lazy(
  () => import("./modules/settings/pages/SettingsGeneralSection"),
);
const SettingsMyModulesSection = lazy(
  () => import("./modules/settings/pages/SettingsMyModulesSection"),
);
const SettingsAboutSection = lazy(
  () => import("./modules/settings/pages/SettingsAboutSection"),
);
const SettingsProfileSection = lazy(
  () => import("./modules/settings/pages/SettingsProfileSection"),
);
const ModuleSettingsPage = lazy(
  () => import("./modules/settings/pages/ModuleSettingsPage"),
);
const SettingsAiSection = lazy(
  () => import("./modules/settings/pages/SettingsAiSection"),
);
const SettingsEmailSection = lazy(
  () => import("./modules/settings/pages/SettingsEmailSection"),
);
const SettingsSignInSection = lazy(
  () => import("./modules/settings/pages/SettingsSignInSection"),
);
const AuditLogPage = lazy(
  () => import("./modules/settings/pages/AuditLogPage"),
);
const RolesPage = lazy(
  () => import("./modules/settings/components/roles/RolesPage"),
);

// AdminPage removed — admin functionality now lives in modules

// Shell components
import AppShell from "./components/AppShell";
import ModuleShell from "./components/ModuleShell";
import { BackButtonGuard } from "./components/shell/BackButtonGuard";
import { markOwnPops } from "./lib/ownPops";
import LoadingSpinner from "./components/LoadingSpinner";
import { OnboardingGuard } from "@/modules/onboarding/components/OnboardingGuard";

/** Relative path of an absolute route path within a module base path. */
function relPath(absolutePath: string, basePath: string): string {
  const rel = absolutePath.replace(basePath, "").replace(/^\//, "");
  return rel || "";
}

/**
 * Whether this page load has had a signed-in session — read by PrivateRoute
 * to decide whether the address it turns away may ride along to the sign-in.
 *
 * It cannot live on the route component: a sign-out flips the module list to
 * its fallback, App rebuilds the router under a new key, and the PrivateRoute
 * rendering the redirect is a fresh instance — a ref there is already gone by
 * then, which is how the page the session ended on reached the next account.
 * Set in App, which no rebuild replaces, and never set by a page load that
 * starts signed out: that is an address opened signed out.
 */
let hadSession = false;

function PrivateRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading, authUnavailable } = useAuthStore();
  const location = useLocation();

  // The outage outranks the spinner. They can be true at once — the retry
  // runs with the previous "no answer" standing — and the reader is by then
  // looking at the screen that carries the button they pressed: the busy
  // state belongs on that button, not on a full-screen spinner that takes the
  // message away for as long as the ask lasts.
  //
  // "We could not ask" is not "you are not signed in": sending the reader to a
  // sign-in form that fails for the same reason loses the route for nothing.
  if (authUnavailable) {
    return <BackendUnavailable />;
  }

  if (isLoading) {
    return <LoadingSpinner fullScreen />;
  }

  if (!isAuthenticated) {
    // The address asked for rides along, so signing in continues to it — a
    // printed label opened signed out would otherwise lose its code. Not the
    // bare root (it is where signing in goes anyway, and it must not outrank
    // the demo launcher), and not the page a session ended on: `hadSession`
    // says this page load carried a session, so the address below is where
    // that session stopped, not where somebody opened signed out.
    const asked = `${location.pathname}${location.search}${location.hash}`;
    return (
      <Navigate
        to="/login"
        replace
        state={
          hadSession || location.pathname === "/" ? undefined : { from: asked }
        }
      />
    );
  }

  return <>{children}</>;
}

type AppProps = {
  /**
   * Where the route tree starts. A data router reads the address the browser
   * is already at, so the application never passes this — it exists for
   * tests, which have no address to be at and cannot write one either:
   * `window.location` survives `history.replaceState` in this jsdom.
   */
  initialEntries?: string[];
};

/** Counts the routers built, so each one can name the provider that renders it. */
let routerSeq = 0;

function App({ initialEntries }: AppProps = {}) {
  const { checkAuth, isAuthenticated, isLoading, authUnavailable } =
    useAuthStore();
  const { enabledModules, isLoading: isLoadingModules } = useModules();

  // The document's language follows the language on screen from the first
  // route, whatever route it is (see the hook).
  useDocumentLanguage();
  useNativeValidationMessages();

  // Modules register here, not at import time: importing a module.ts drags
  // in that module's registration code and its API layer, and none of it
  // belongs in the entry chunk a signed-out visitor downloads or in the
  // first paint of an organization that switched the module off. The import
  // is the registration (a side effect of the module file), so this effect
  // is the whole act; it re-runs when the enabled list changes — an
  // organization or module switch imports what arrived with it.
  // The list whose chunks are actually in the registry — not a boolean.
  // A boolean stays true for ever after the first registration, so when the
  // enabled list changed while the new chunks were still importing, the memo
  // below rebuilt the routes too early, `setModulesRegistered(true)` then
  // changed no state, and nothing ever rebuilt them: the page stayed a 404
  // until a full reload.
  const [registeredFor, setRegisteredFor] = useState<readonly string[] | null>(
    null,
  );
  // Whether an enabled module's code or its translations did not
  // arrive. Without the code its routes are not in the router, and the reader
  // would meet Page Not Found on a module that is switched on; without the
  // translations, a screen of keys.
  const [chunksFailed, setChunksFailed] = useState(false);
  useEffect(() => {
    // The context hands the default install's list while the real one is in
    // flight — importing eighteen modules off that guess is exactly the
    // waste this replaced, and the gate above keeps the screen up anyway.
    // The list that survived a failed read is empty on purpose; a retry
    // re-runs this with whatever it brings.
    if (!isAuthenticated || isLoadingModules) return;
    let cancelled = false;
    Promise.all([
      registerModules(enabledModules),
      // The translations of the same modules, and the launcher's: the home
      // screen is a module no list names.
      loadModuleCatalogs(["launcher", ...enabledModules]),
    ]).then(([failed, translated]) => {
      if (cancelled) return;
      setChunksFailed(failed.length > 0 || !translated);
      // ModulesContext applied the overrides when this list changed —
      // before these imports landed, so modules bringing i18n or theme
      // overrides had nothing in the registry to override with. Now they
      // are in, and the application has to read them again.
      moduleRegistry.applyI18nOverrides(enabledModules);
      moduleRegistry.applyThemeOverrides(enabledModules);
      setRegisteredFor(enabledModules);
    });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, isLoadingModules, enabledModules]);

  // True only while the registry holds exactly the list on screen. Compared by
  // content, so a fresh array of the same names does not send the reader back
  // to the spinner; while the chunks are still importing it is false, the gate
  // below holds the spinner, and the memos build from a filled registry when
  // they land.
  const modulesRegistered =
    registeredFor !== null &&
    registeredFor.length === enabledModules.length &&
    registeredFor.every((name, index) => name === enabledModules[index]);

  // Separate modules into: those with module-scoped nav (wrapped in ModuleShell)
  // vs. those with flat routes (rendered directly in AppShell content area).
  // Both memos read the registry, and the enabled list can be in hand while
  // the module chunks are still importing — building against a half-filled
  // registry and never recomputing is how every module path ends up a 404.
  // Until registration lands the answers are empty; the gate above keeps
  // the screen on the spinner meanwhile.
  const { shellModules, flatRoutes } = useMemo(() => {
    if (!modulesRegistered) return { shellModules: [], flatRoutes: [] };

    const enabled = enabledModules
      .map((modName) => moduleRegistry.getModule(modName))
      .filter((mod): mod is FrontendModule => Boolean(mod));
    const mounted = shellRoutes(enabled);
    // Exclude index routes from flat list — RootRedirect owns the root index.
    return {
      shellModules: mounted.shellModules,
      flatRoutes: mounted.flatRoutes.filter((r) => !r.index),
    };
  }, [enabledModules, modulesRegistered]);

  // Dynamic settings sections contributed by enabled modules.
  const settingsSections = useMemo(
    () =>
      modulesRegistered
        ? moduleRegistry.getSettingsSections(enabledModules)
        : [],
    [enabledModules, modulesRegistered],
  );

  // Above the early returns on purpose: a hook is called on every render or
  // the rules of hooks have a word for it. The router is rebuilt when the
  // route tree changes — module registration at boot, and a profile switch
  // later. Each router gets its own `key` below: without a fresh provider per
  // router, a module leaving the list sent the reader away from the page they
  // were on — a legacy redirect rendered in its place.
  const { router, key: routerKey } = useMemo(() => {
    const routes = createAppRoutes(shellModules, flatRoutes, settingsSections);
    const created = initialEntries
      ? createMemoryRouter(routes, { initialEntries })
      : createBrowserRouter(routes);
    return { router: markOwnPops(created), key: (routerSeq += 1) };
  }, [shellModules, flatRoutes, settingsSections, initialEntries]);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  // The flag PrivateRoute reads outlives the route tree: recorded here, in
  // the component no router rebuild replaces, and only once this page load
  // really holds a session (see `hadSession` above).
  useEffect(() => {
    if (isAuthenticated) hadSession = true;
  }, [isAuthenticated]);

  // The boot spinner belongs to a boot. With the outage screen up, the retry
  // keeps it: the reader is answering the message on that screen, and the
  // button names the attempt in flight. `authUnavailable` stands through the
  // retry for exactly this reason — see authStore.checkAuth.
  // The registration gate stands next to the two loads it depends on: the
  // module list, then those modules' chunks and translations. Signed out,
  // none runs — the sign-in screen needs no module registry and reads the
  // core's translations alone, and holding it behind a spinner would be
  // waiting for work that is never coming.
  if (
    (isLoading && !authUnavailable) ||
    isLoadingModules ||
    (isAuthenticated && !modulesRegistered)
  ) {
    return <LoadingSpinner fullScreen />;
  }

  // Part of a module did not arrive. Say so and offer a reload: it fetches
  // the current index.html, so a chunk renamed by a deploy is found under its
  // new name.
  if (chunksFailed) {
    return (
      <ModulesUnavailable
        reason="chunks"
        onRetry={async () => window.location.reload()}
      />
    );
  }

  return (
    <Suspense fallback={<LoadingSpinner fullScreen />}>
      {/* No transitions: a tap on a screen not downloaded yet would keep the old
          screen up, with the new address, until the chunk landed — no sign the
          tap did anything. The nearest boundary answers at once instead. */}
      <RouterProvider key={routerKey} router={router} useTransitions={false} />
    </Suspense>
  );
}

/**
 * A route page starts fresh when its address changes.
 *
 * A route element is reused when only its parameters change, so a detail page
 * kept the previous record's open sheets and half-typed notes while the new
 * record loaded. The path is the page's identity: a different record, a
 * different page. The query string is not — it narrows the same page — so it
 * stays outside the key.
 *
 * One component can also serve several paths as one screen: the location tree
 * with its selection, the statistics tabs. That screen owns its own selection,
 * so `keepMounted` leaves it running across those paths instead of restarting
 * it — otherwise choosing a location would clear the tree's search and close
 * the branches the reader opened.
 */
export function RouteFreshAtPath({
  children,
  keepMounted = false,
}: {
  children: ReactNode;
  /** One component, several paths, one screen that survives a path change. */
  keepMounted?: boolean;
}) {
  const { pathname } = useLocation();
  if (keepMounted) return <>{children}</>;
  return <Fragment key={pathname}>{children}</Fragment>;
}

/**
 * The application's route tree, as the elements it is declared in.
 *
 * This is the seam the error screen is tested at: `createAppRoutes` turns this
 * into a data router's route objects, and a test can build the same tree with
 * one route planted to fail. Keeping the declaration in JSX keeps the diff
 * that moved the router honest — the routes below are the routes that were
 * here before, only no longer under a `<Routes>` element.
 */
export function appRouteTree(
  shellModules: FrontendModule[],
  flatRoutes: ModuleRoute[],
  settingsSections: SettingsSection[],
) {
  // A component on more than one path is one screen with several addresses.
  // Counted once over the whole tree, so no page has to say it again.
  const routesPerComponent = new Map<ModuleRoute["component"], number>();
  for (const route of [
    ...flatRoutes,
    ...shellModules.flatMap((mod) => mod.routes),
  ]) {
    routesPerComponent.set(
      route.component,
      (routesPerComponent.get(route.component) ?? 0) + 1,
    );
  }
  const keepMounted = (component: ModuleRoute["component"]) =>
    (routesPerComponent.get(component) ?? 0) > 1;

  return (
    <>
      {/* Public routes */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
      <Route path="/join" element={<JoinOrganizationPage />} />
      {/* Old invitation links name the code in the path; without this
            route they fell through the catch-all to "/" and, signed out,
            silently on to /login — the own-organization trap. */}
      <Route path="/join/:token" element={<JoinOrganizationPage />} />
      {/* A page without an account (`modules/<name>/public.ts`) is served by
            `PublicApp`, a tree of its own — see publicRoutes.ts. It cannot
            live here: the glob above hands whoever reaches this file every
            module in the application. */}
      {/* Onboarding — protected (requires auth) but outside AppShell */}
      <Route
        path="/onboarding"
        element={
          <PrivateRoute>
            <OnboardingPage />
          </PrivateRoute>
        }
      />
      {/* Protected routes — AppShell replaces Layout */}
      <Route
        path="/"
        element={
          <PrivateRoute>
            <OnboardingGuard>
              {/* No error boundary around the shell: a route that throws is
                    the route tree's own failure, and `createAppRoutes` names
                    the screen for it. A boundary here would answer in its own
                    words — one screen for one failure. */}
              <BackButtonGuard />
              <AppShell />
            </OnboardingGuard>
          </PrivateRoute>
        }
      >
        {/* Home — Launcher tile grid, or the focused module when just one module is shown */}
        <Route index element={<RootRedirect />} />
        {/* Launcher stays reachable at a stable URL even when the root
              index redirects to the focused module */}
        <Route path="launcher" element={<LauncherRoute />} />

        {/* Module-scoped routes wrapped in ModuleShell (modules with moduleNav) */}
        {shellModules.map((mod) => {
          const base = mod.moduleNav!.basePath; // e.g. '/inventory'
          const baseSegment = base.replace(/^\//, ""); // 'inventory'
          return (
            <Route
              key={mod.name}
              path={`${baseSegment}/*`}
              element={<ModuleShell moduleName={mod.name} />}
            >
              {mod.routes.map((route) => {
                const rel = relPath(route.path, base);
                const element = (
                  <RouteFreshAtPath keepMounted={keepMounted(route.component)}>
                    <RouteGate route={route}>
                      <route.component />
                    </RouteGate>
                  </RouteFreshAtPath>
                );
                if (rel === "") {
                  return (
                    <Route key={`${mod.name}-index`} index element={element} />
                  );
                }
                return <Route key={route.path} path={rel} element={element} />;
              })}
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          );
        })}

        {/* Flat module routes (modules without moduleNav — old-style single-path modules) */}
        {flatRoutes.map((route) => (
          <Route
            key={route.path}
            path={
              route.path.startsWith("/") ? route.path.substring(1) : route.path
            }
            element={
              <RouteFreshAtPath keepMounted={keepMounted(route.component)}>
                <RouteGate route={route}>
                  <route.component />
                </RouteGate>
              </RouteFreshAtPath>
            }
          />
        ))}

        {/* App Store (admin-only, guard inside component) */}
        <Route
          path="apps"
          element={
            <FocusLockGate>
              <AppStore />
            </FocusLockGate>
          }
        />

        {/* Settings (SettingsShell with sidebar + sub-sections) */}
        <Route path="settings" element={<SettingsShell />}>
          <Route index element={<SettingsGeneralSection />} />
          <Route path="my-modules" element={<SettingsMyModulesSection />} />
          <Route path="about" element={<SettingsAboutSection />} />
          <Route path="profile" element={<SettingsProfileSection />} />
          <Route path="modules/:name" element={<ModuleSettingsPage />} />
          <Route path="ai" element={<SettingsAiSection />} />
          <Route path="email" element={<SettingsEmailSection />} />
          <Route
            path="sign-in"
            element={
              <>
                <SignInRefusal />
                <SettingsSignInSection />
              </>
            }
          />
          <Route path="audit-log" element={<AuditLogPage />} />
          {/* Access & Roles — the RBAC matrix; admin-only by default
                (settingsAccess.ts denies what is not explicitly member-listed). */}
          <Route path="roles" element={<RolesPage />} />
          {LEGACY_SETTINGS_REDIRECTS.map((alias) => (
            <Route
              key={alias.from}
              path={alias.from}
              element={<LegacyRedirectTo {...alias} />}
            />
          ))}
          {/* Module-contributed settings sections */}
          {settingsSections.map((section) => (
            <Route
              key={section.path}
              path={section.path}
              element={<section.component />}
            />
          ))}
        </Route>

        {/* Backward-compatibility redirect aliases: a table, see legacyRedirects */}
        {LEGACY_REDIRECTS.map((alias) => (
          <Route
            key={alias.from}
            path={alias.from}
            element={<LegacyRedirectTo {...alias} />}
          />
        ))}

        {/* 404 inside AppShell */}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      {/* Unknown top-level paths → redirect to home */}
      <Route path="*" element={<Navigate to="/" replace />} />{" "}
    </>
  );
}

/**
 * The route tree as a data router's route objects.
 *
 * `errorElement` is armed only by a data router, so this is where the error
 * screen is actually wired: every top-level route is handed the
 * same `ErrorPage`, which is why the tree above carries none of its own. The
 * `.map` is the whole point of the seam — one place, one screen, no route
 * left to fail into the boundary above the router.
 */
export function createAppRoutes(
  shellModules: FrontendModule[],
  flatRoutes: ModuleRoute[],
  settingsSections: SettingsSection[],
): RouteObject[] {
  return createRoutesFromElements(
    appRouteTree(shellModules, flatRoutes, settingsSections),
  ).map((route) => ({ ...route, errorElement: <ErrorPage /> }));
}

/**
 * Renders a route only while one of the modules it needs is enabled, else the
 * 404, and only to a role that may read it, else the refusal. The page is not
 * mounted behind the refusal: its controls and requests would all be refused.
 */
function RouteGate({
  route: { requiresModules, readPermission },
  children,
}: {
  route: ModuleRoute;
  children: ReactNode;
}) {
  const { enabledModules } = useModules();
  const user = useAuthStore((s) => s.user);
  if (
    requiresModules &&
    !requiresModules.some((name) => enabledModules.includes(name))
  ) {
    return <NotFoundPage />;
  }
  // Without the permission list there is nothing to say a key is missing from.
  if (
    readPermission?.length &&
    user?.permissions &&
    !readPermission.some((key) => holdsPermission(user, key))
  ) {
    return <RefusedRoute permission={readPermission[0]} />;
  }
  return <>{children}</>;
}

/** The refusal in place of a page, under the title of the section it sits in. */
function RefusedRoute({ permission }: { permission: string }) {
  // Handed over by ModuleShell; a flat route has no shell and no header.
  const sectionTitle = useOutletContext<string | undefined>();
  const { setHeader } = useModulePageHeader();
  useEffect(() => {
    if (sectionTitle) setHeader({ title: sectionTitle });
  }, [sectionTitle, setHeader]);
  return <AccessRefused permission={permission} />;
}

export default App;
