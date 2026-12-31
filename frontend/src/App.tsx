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
import { loadAppCatalogs, loadModuleCatalogs } from "./i18n/config";
import { FocusLockGate } from "./components/FocusLockGate";
import { SignInRefusal } from "./components/signIn/SignInRefusal";
import { goToProvider } from "./lib/signInAgain";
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
// Not lazy on purpose: this is the route tree's `errorElement`, and an error
// screen that has to be downloaded first may never arrive.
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
const SettingsBackupsSection = lazy(
  () => import("./modules/settings/pages/SettingsBackupsSection"),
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
 * Whether this page load has had a signed-in session. PrivateRoute reads it to
 * decide whether the address it turns away may ride along to the sign-in.
 *
 * It cannot be a ref on the route component: a sign-out changes the module
 * list, App rebuilds the router under a new key, and the PrivateRoute that
 * redirects is a fresh instance.
 */
let hadSession = false;

/** The page waits while the browser goes to the provider, to come back to it. */
function ToProvider({ url }: { url: string }) {
  useEffect(() => goToProvider(url), [url]);
  return <LoadingSpinner fullScreen />;
}

function PrivateRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading, authUnavailable, signInAgainAt } =
    useAuthStore();
  const location = useLocation();

  // The outage outranks the spinner: during a retry both are true, and the busy
  // state belongs on the button the reader pressed. "We could not ask" is not
  // "you are not signed in", so no sign-in form either.
  if (authUnavailable) {
    return <BackendUnavailable />;
  }

  if (isLoading) {
    return <LoadingSpinner fullScreen />;
  }

  if (!isAuthenticated) {
    // Only from here: the sign-in screen, where a refusal at the provider
    // lands, must not send the reader back.
    if (signInAgainAt) return <ToProvider url={signInAgainAt} />;
    // The address asked for rides along, so signing in continues to it (a
    // printed label opened signed out keeps its code). Not the bare root, which
    // must not outrank the demo launcher, and not the page a session ended on
    // (`hadSession`).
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
   * Where the route tree starts. Only tests pass it: a data router reads the
   * browser's address, and `window.location` survives `history.replaceState` in
   * this jsdom.
   */
  initialEntries?: string[];
};

/** Counts the routers built, so each one can name the provider that renders it. */
let routerSeq = 0;

function App({ initialEntries }: AppProps = {}) {
  const { checkAuth, isAuthenticated, isLoading, authUnavailable } =
    useAuthStore();
  const { enabledModules, isLoading: isLoadingModules } = useModules();

  // Follows the language on screen on every route.
  useDocumentLanguage();
  useNativeValidationMessages();

  // Modules register here, not at import time: importing a module.ts brings its
  // registration code and API layer, which belong neither in a signed-out
  // visitor's entry chunk nor in an organization that switched the module off.
  //
  // State holds the list that is registered, not a boolean: a boolean stays
  // true when the enabled list changes, so the routes would never be rebuilt
  // once the new chunks land and their pages would stay a 404.
  const [registeredFor, setRegisteredFor] = useState<readonly string[] | null>(
    null,
  );
  // Whether an enabled module's code or translations did not arrive. Without
  // the code its pages would be a 404, without the translations a screen of
  // keys.
  const [chunksFailed, setChunksFailed] = useState(false);
  useEffect(() => {
    // While the real list loads the context hands out the default install's
    // list; do not import modules off that guess. After a failed read the list
    // is empty, and a retry re-runs this.
    if (!isAuthenticated || isLoadingModules) return;
    let cancelled = false;
    Promise.all([
      registerModules(enabledModules),
      // The launcher is a module no list names, so its translations are added
      // here.
      loadModuleCatalogs(["launcher", ...enabledModules]),
      loadAppCatalogs(),
    ]).then(([failed, translated, appTranslated]) => {
      if (cancelled) return;
      setChunksFailed(failed.length > 0 || !translated || !appTranslated);
      // ModulesContext applied the overrides when the list changed, before
      // these imports landed; apply them again now that the modules are
      // registered.
      moduleRegistry.applyI18nOverrides(enabledModules);
      moduleRegistry.applyThemeOverrides(enabledModules);
      setRegisteredFor(enabledModules);
    });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, isLoadingModules, enabledModules]);

  // True only while the registry holds exactly the list on screen. Compared by
  // content, so a fresh array of the same names does not bring the spinner
  // back.
  const modulesRegistered =
    registeredFor !== null &&
    registeredFor.length === enabledModules.length &&
    registeredFor.every((name, index) => name === enabledModules[index]);

  // Modules with module-scoped nav are wrapped in ModuleShell, the rest are
  // flat routes in the AppShell content area. Both memos read the registry, so
  // they stay empty until it is filled; the gate below holds the spinner
  // meanwhile.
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

  // Above the early returns because it is a hook. The router is rebuilt when
  // the route tree changes (module registration, a profile switch), and each
  // gets its own `key` below: without a fresh provider, a module leaving the
  // list sends the reader to a legacy redirect instead of their page.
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

  // Recorded here because no router rebuild replaces this component.
  useEffect(() => {
    if (isAuthenticated) hadSession = true;
  }, [isAuthenticated]);

  // During a retry the outage screen stays up instead of the boot spinner,
  // because its button shows the attempt in flight (see authStore.checkAuth).
  // Signed out, nothing waits for modules: none are loaded.
  if (
    (isLoading && !authUnavailable) ||
    isLoadingModules ||
    (isAuthenticated && !modulesRegistered)
  ) {
    return <LoadingSpinner fullScreen />;
  }

  // Part of a module did not arrive. A reload fetches the current index.html,
  // so a chunk renamed by a deploy is found under its new name.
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
      {/* No transitions: a tap on a screen not downloaded yet would keep
          the old screen under the new address, with no sign the tap did
          anything. */}
      <RouterProvider key={routerKey} router={router} useTransitions={false} />
    </Suspense>
  );
}

/**
 * Gives a route page fresh state when its path changes.
 *
 * React reuses a route element when only its parameters change, so a detail
 * page would keep the previous record's open sheets and half-typed notes. The
 * query string only narrows the same page and stays outside the key.
 *
 * `keepMounted` is for one component serving several paths as one screen (the
 * location tree, the statistics tabs): it owns its selection, and a restart
 * would clear its search and close open branches.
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
 * The application's route tree, as JSX elements. Separate from
 * `createAppRoutes` so a test can build the same tree with one route planted to
 * fail.
 */
export function appRouteTree(
  shellModules: FrontendModule[],
  flatRoutes: ModuleRoute[],
  settingsSections: SettingsSection[],
) {
  // A component on more than one path is one screen with several addresses.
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
      {/* Old invitation links name the code in the path. Without this route
          they fall through to "/" and, signed out, to /login, where a visitor
          would create an organization of their own. */}
      <Route path="/join/:token" element={<JoinOrganizationPage />} />
      {/* A page without an account (`modules/<name>/public.ts`) is served by
          `PublicApp`, see publicRoutes.ts. It cannot live here, where every
          module in the application is loaded. */}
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
              {/* No error boundary around the shell: `createAppRoutes` names
                  the screen for a route that throws. */}
              <BackButtonGuard />
              <AppShell />
            </OnboardingGuard>
          </PrivateRoute>
        }
      >
        {/* Home — Launcher tile grid, or the focused module when just one module is shown */}
        <Route index element={<RootRedirect />} />
        {/* A stable URL for the launcher even when the root index redirects to
            the focused module. */}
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
                <SignInRefusal trial />
                <SettingsSignInSection />
              </>
            }
          />
          <Route path="backups" element={<SettingsBackupsSection />} />
          <Route path="audit-log" element={<AuditLogPage />} />
          {/* The RBAC matrix; admin-only by default (settingsAccess.ts denies
              what is not explicitly member-listed). */}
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
 * The route tree as a data router's route objects. `errorElement` works only in
 * a data router, so it is set here: on every route, so that a screen inside the
 * shell fails on its own and leaves the header and the navigation in use.
 */
export function createAppRoutes(
  shellModules: FrontendModule[],
  flatRoutes: ModuleRoute[],
  settingsSections: SettingsSection[],
): RouteObject[] {
  return createRoutesFromElements(
    appRouteTree(shellModules, flatRoutes, settingsSections),
  ).map((route) => ({
    ...route,
    errorElement: <ErrorPage />,
    children: route.children?.map(failingInShell),
  })) as RouteObject[];
}

function failingInShell(route: RouteObject): RouteObject {
  const errorElement = <ErrorPage inShell />;
  if (route.index) return { ...route, errorElement };
  return {
    ...route,
    errorElement,
    children: route.children?.map(failingInShell),
  };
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
