import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  Suspense,
} from "react";
import { lazyPart } from "@/lib/staleChunk";
import { Outlet, Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useFormGuardStore } from "@/store/formGuardStore";
import { Settings, Search, ChevronLeft } from "lucide-react";
import { useModules } from "@/contexts/ModulesContext";
import { useAuthStore } from "@/store/authStore";
import { BrandLogo } from "@/components/ui/BrandLogo";
import LoadingSpinner from "@/components/LoadingSpinner";
import ModulesUnavailable from "@/components/ModulesUnavailable";
import { useProfileTheme } from "@/hooks/useProfileTheme";
import { useActiveProfile } from "@/hooks/useActiveProfile";
import { holdsPermission } from "@/hooks/useHasPermission";
import { useRoleCheck } from "@/hooks/useHasRole";
import { useRouteScroll } from "@/hooks/useRouteScroll";
import { useRouteAnnouncement } from "@/hooks/useRouteAnnouncement";
import { useShellBack } from "@/hooks/useShellBack";
import { screensOf } from "./shell/screensOf";
import {
  moduleRegistry,
  applyNavOverrides,
  findActiveNavItem,
  resolveModuleTarget,
} from "@/lib/moduleRegistry";
import type { ModuleNavItem } from "@/lib/moduleRegistry";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { takeUnsavedNote } from "@/lib/signInAgain";
import { isNopadRoute } from "@/lib/nopadRoutes";
// How long the shell waits for a caller to toast the session end itself.
const trimPath = (path: string) => path.replace(/\/+$/, "") || "/";

const SESSION_END_GRACE_MS = 300;
// The sentences of the API client that already say work was not saved. The
// plain one a read gets says nothing about it, so it does not count.
const SESSION_END_KEYS = [
  "errors.sessionEnded",
  "errors.sessionEndedReadUnsaved",
] as const;

/**
 * Whether `pathname` is the focused module's start screen, where `/` redirects,
 * so Back to home cannot leave it.
 */
function isFocusHome(focusModule: string | null, pathname: string): boolean {
  const focused = focusModule ? moduleRegistry.getModule(focusModule) : null;
  return (
    !!focused && trimPath(pathname) === trimPath(resolveModuleTarget(focused))
  );
}

/**
 * A request with no toast of its own would end the session silently, so the shell
 * says form work was not kept, unless a catch block's toast already does.
 */
function sayWorkWasNotKept(t: (key: string) => string): void {
  const sentences = SESSION_END_KEYS.map((key) => t(key));
  const shown = toast
    .getToasts()
    .some(
      (item) =>
        !("dismiss" in item) &&
        typeof item.title === "string" &&
        sentences.includes(item.title),
    );
  if (shown) return;
  toast.error(t("errors.sessionEndedReadUnsaved"), {
    id: "session-ended-unsaved",
  });
}

const DemoSandboxNotice = lazyPart(() =>
  import("@/components/demo/DemoSandboxNotice").then((m) => ({
    default: m.DemoSandboxNotice,
  })),
);

/** Asks for the notice's code on a public demo alone: no other installation
 *  downloads it. */
function DemoNotice() {
  if (!useInitStatus().data?.is_demo) return null;
  return (
    <Suspense fallback={null}>
      <DemoSandboxNotice />
    </Suspense>
  );
}
const NotificationTray = lazyPart(
  () => import("@/modules/announcements/components/NotificationTray"),
);
const NotificationsWebSocketBridge = lazyPart(() =>
  import("@/modules/announcements/components/NotificationsWebSocketBridge").then(
    (m) => ({ default: m.default }),
  ),
);
import { ThemeToggle } from "./ThemeToggle";
import { LanguageSelector } from "./LanguageSelector";
import { CommandPalette } from "./CommandPalette";
import { Slot } from "./Slot";
import { MobileModuleNav } from "./shell/MobileModuleNav";
import { ModuleSwitcher } from "./shell/ModuleSwitcher";
import { UserMenu } from "./shell/UserMenu";
import { FocusModeMarker } from "./shell/FocusModeMarker";
import { useNavLeaveGuard } from "@/hooks/useNavLeaveGuard";
import { useActionBarStore } from "@/store/actionBarStore";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useInitStatus } from "@/hooks/useInitStatus";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

/** A screen with a step due takes the bottom of a phone screen, replacing the module navigation. */
function useBottomBar(hasNav: boolean) {
  const actionBarShown = useActionBarStore((state) => state.claims.length > 0);
  return {
    showMobileNav: hasNav && !actionBarShown,
    hasBottomBar: hasNav || actionBarShown,
  };
}

export default function AppShell() {
  const { t } = useTranslation("common");
  const {
    enabledModules,
    hiddenModules,
    focusModule,
    focusStatus,
    modulesError,
    refreshModules,
  } = useModules();
  const { user, logout } = useAuthStore();
  const location = useLocation();
  const navigate = useNavigate();
  const [cmdOpen, setCmdOpen] = useState(false);
  const canSee = useRoleCheck();

  // Said on the way back: the trip to the provider left no page to say it on.
  useEffect(() => {
    if (takeUnsavedNote()) {
      toast.error(t("errors.signedInAgainUnsaved"), { duration: 10_000 });
    }
  }, [t]);

  // Per-profile accent palette — applied after module
  // themes so the profile wins on conflicting keys.
  useProfileTheme();

  // Per-profile branding subtitle: "Inventari
  // for Home" / "Inventari for Business" — resolved from the active profile.
  const activeProfile = useActiveProfile();
  // In a one-module workspace the profile label would name a scope that is gone;
  // with focus state unknown, claim neither.
  const subtitleKey =
    focusModule || (focusStatus ?? "ready") !== "ready"
      ? null
      : (activeProfile?.branding?.subtitle_key ?? null);
  // The launcher is set aside when just one module is shown; the root leads to the focused module.
  const homePath = focusModule ? "/" : "/launcher";
  useEffect(() => {
    const handleLogout = () => {
      // The sign-in drops whatever a form on screen holds.
      if (useFormGuardStore.getState().dirtyForm !== null) {
        window.setTimeout(() => sayWorkWasNotKept(t), SESSION_END_GRACE_MS);
      }
      logout("sessionEnded");
      navigate("/login");
    };
    window.addEventListener("auth:logout", handleLogout);
    return () => window.removeEventListener("auth:logout", handleLogout);
  }, [logout, navigate, t]);

  // Searches every enabled module, hidden ones too: a direct link needs its shell
  // and header. A core section the focus module adopted (labels, scanner,
  // including `/labels/scan/:code` on stickers) renders under its banner.
  const activeModule = moduleRegistry.getShellModule(
    location.pathname,
    enabledModules,
    focusModule,
  );

  // The header's exits (logo, settings, user menu, module switcher) ask a dirty
  // form before navigating, as the module tabs and mobile bar do.
  const { guardNavigate, guardClick, confirmDialogProps } = useNavLeaveGuard();

  const visibleModules = moduleRegistry.getVisibleModules(
    enabledModules,
    hiddenModules,
  );

  const moduleNav = activeModule?.moduleNav ?? null;
  // A phone hides the page header's arrow, so the shell's goes back, or for a
  // direct link up to the nearest existing screen.
  const routeExists = useMemo(
    () => screensOf(enabledModules, moduleNav),
    [enabledModules, moduleNav],
  );
  const goBack = useShellBack(moduleNav?.basePath, homePath, routeExists);
  // With just one module shown, home is that module's own start screen: Back
  // from it would land on it again, so the arrow is left off there.
  const atFocusHome = isFocusHome(focusModule, location.pathname);

  useRouteScroll();
  const pageAnnouncement = useRouteAnnouncement(location.pathname);

  const navOverrides = useMemo(
    () => moduleRegistry.getNavOverrides(enabledModules),
    [enabledModules],
  );

  const allNavItems = useMemo(() => {
    if (!moduleNav || !activeModule) return [];
    // The focus module's tabs gain its adopted core sections (deduped by
    // path); every other module keeps exactly its own items.
    const items = moduleRegistry.getShellNavItems(activeModule, focusModule);
    // Same two gates as ModuleShell's desktop tabs, the module one included: a
    // tab needing a disabled module stays off the phone too.
    return applyNavOverrides(items, navOverrides)
      .filter((item) => canSee(item.roles))
      .filter(
        (item) => !item.permission || holdsPermission(user, item.permission),
      )
      .filter(
        (item) =>
          !item.requiresModules ||
          item.requiresModules.some((name) => enabledModules.includes(name)),
      );
  }, [
    moduleNav,
    activeModule,
    focusModule,
    navOverrides,
    canSee,
    user,
    enabledModules,
  ]);

  const activeItem = useMemo(
    () =>
      findActiveNavItem(
        location.pathname,
        // Every declared tab, gated or not (as ModuleShell): a hidden tab's
        // page must not light the base one.
        activeModule
          ? moduleRegistry.getShellNavItems(activeModule, focusModule)
          : [],
        moduleNav?.basePath,
      ),
    [activeModule, focusModule, location.pathname, moduleNav?.basePath],
  );

  const isActive = (path: string) => activeItem?.path === path;

  const mobileNavItems = useMemo(() => {
    if (!allNavItems.length) return { bar: [], more: [], hasBar: false };
    const position = (i: ModuleNavItem) => i.mobileOrder ?? i.order ?? 100;
    const sorted = [...allNavItems].sort((a, b) => position(a) - position(b));
    const mobile = sorted.filter((i) => i.showOnMobile !== false);
    const bar = mobile.filter((i) => i.mobileBar);
    if (!bar.length) return { bar: mobile, more: [], hasBar: false };
    // Single-module mode adds sections of the core to the module's own tabs.
    // Beside More the bar has room for four words, so the module's last tab
    // moves there and the added one, scanning, stays under the thumb.
    const own = new Set(moduleNav?.items.map((i) => i.path));
    if (bar.length > 4 && bar.some((i) => !own.has(i.path))) {
      const last = bar.filter((i) => own.has(i.path)).pop();
      if (last) bar.splice(bar.indexOf(last), 1);
    }
    return {
      bar,
      more: mobile.filter((i) => !bar.includes(i)),
      hasBar: true,
    };
  }, [allNavItems, moduleNav]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, []);

  const handleClosePalette = useCallback(() => setCmdOpen(false), []);

  const handleLogout = useCallback(async () => {
    await logout();
  }, [logout]);

  const isNopad = isNopadRoute(location.pathname);

  const otherModuleLinks = useMemo(() => {
    return visibleModules
      .filter((mod) => mod !== activeModule)
      .filter((mod) => mod.moduleNav?.basePath && mod.launcher)
      .map((mod) => ({
        basePath: mod.moduleNav!.basePath!,
        displayName: makeTDynamic(t)(
          mod.launcher!.mobileDisplayName ?? mod.launcher!.displayName,
        ),
        icon: mod.launcher!.icon,
      }));
  }, [visibleModules, activeModule, t]);

  const { showMobileNav, hasBottomBar } = useBottomBar(
    mobileNavItems.bar.length > 1,
  );

  // Scroll padding for the fixed bar applies only inside the shell; setup and
  // sign-in have no bar. See `html.app-shell` in index.css.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("app-shell");
    return () => root.classList.remove("app-shell");
  }, []);

  // Publishes the notice strip's height (`--app-notice-height`) so module sticky
  // bars stack under it. From `md:` only: on a phone the strip scrolls away.
  const noticeStripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = noticeStripRef.current;
    if (!strip || typeof ResizeObserver === "undefined") return;
    // On the root, not on `main`: the page scrolls as a whole, and the scroll
    // padding that keeps a focused field clear of the bars is set there.
    const root = document.documentElement;
    const wide = window.matchMedia?.("(min-width: 768px)");
    const publish = () =>
      root.style.setProperty(
        "--app-notice-height",
        `${wide && !wide.matches ? 0 : strip.getBoundingClientRect().height}px`,
      );
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(strip);
    wide?.addEventListener("change", publish);
    return () => {
      observer.disconnect();
      wide?.removeEventListener("change", publish);
      root.style.removeProperty("--app-notice-height");
    };
  }, []);

  // `overflow-x-clip`, not `-hidden`: `hidden` makes a scroll container, and
  // `sticky` descendants would stick to it instead of the window.
  return (
    <div className="min-h-dvh bg-surface overflow-x-clip">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[var(--z-notification)] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-primary-700 dark:focus:bg-primary-800 focus:text-white focus:shadow-lg"
      >
        {t("common:a11y.skipToContent", "Skip to content")}
      </a>
      {/* ── Top Bar ────────────────────────────────────────────────── */}
      {/* The module's menu under the bar carries the line of both. */}
      <header
        className="fixed top-0 left-0 right-0 z-[var(--z-app-bar)] h-[var(--app-bar-height)] pt-[env(safe-area-inset-top,0px)] bg-surface-card border-b border-border md:has-[+main_[data-module-nav]]:border-b-transparent flex items-center pl-[calc(0.75rem+env(safe-area-inset-left,0px))] pr-[calc(0.75rem+env(safe-area-inset-right,0px))] lg:px-4 gap-1 sm:gap-2"
        onClickCapture={guardClick}
      >
        {/* ── Left: Logo + module breadcrumb ── */}
        <div className="flex items-center gap-0.5 sm:gap-1.5 min-w-0 flex-1 md:flex-none">
          {activeModule?.launcher ? (
            <>
              {!atFocusHome && (
                <Button
                  onClick={() => guardNavigate(goBack)}
                  variant="ghost"
                  size="icon"
                  className="md:hidden -ml-1 shrink-0 text-on-muted hover:text-on"
                  aria-label={t("actions.back", "Back")}
                >
                  <ChevronLeft size={18} />
                </Button>
              )}

              {/* `py-2.5` gives the logo link a 44px touch area within the
                  56px header. */}
              <Link
                to={homePath}
                className="hidden md:flex items-center gap-2 py-2.5 text-base font-semibold text-primary-600 shrink-0 mr-1"
              >
                <BrandLogo subtitleKey={subtitleKey} />
              </Link>

              <ModuleSwitcher
                activeModule={activeModule}
                enabledModules={enabledModules}
                hiddenModules={hiddenModules}
              />
            </>
          ) : (
            <Link
              to={homePath}
              className="flex items-center gap-2 py-2.5 text-base font-semibold text-primary-600 min-w-0"
            >
              <BrandLogo subtitleKey={subtitleKey} />
            </Link>
          )}
          <FocusModeMarker />
        </div>

        {/* Below md the left group already grows; a second growing box would
            squeeze the single-module marker to a letter. */}
        <div className="hidden md:block flex-1" />

        {/* ── Right: actions ── */}
        {/* On a phone the gaps close so the module name gets the width; 44 px
            targets keep icons apart. */}
        <div className="flex items-center sm:gap-1 shrink-0">
          <Button
            onClick={() => setCmdOpen(true)}
            variant="outline"
            size="sm"
            className="hidden sm:flex touch:min-w-touch bg-transparent text-sm text-on-muted"
            aria-keyshortcuts="Control+K Meta+K"
          >
            <Search size={15} />
            {/* The visible words are its name, also below `lg:`; an
                `aria-label` omitting them could not be spoken by a voice
                user. */}
            <span className="sr-only lg:not-sr-only">
              {t("commandPalette.placeholder")}
            </span>
            <kbd
              aria-hidden="true"
              className="hidden lg:inline px-1 rounded text-[10px] font-mono border border-border bg-surface text-on-muted"
            >
              ⌘K
            </kbd>
          </Button>

          <Button
            onClick={() => setCmdOpen(true)}
            variant="ghost"
            size="icon"
            className="sm:hidden text-on-muted"
            aria-label={t("commandPalette.placeholder")}
            aria-keyshortcuts="Control+K Meta+K"
          >
            <Search size={18} />
          </Button>

          {enabledModules.includes("announcements") && (
            <Suspense fallback={null}>
              <NotificationsWebSocketBridge />
              <NotificationTray />
            </Suspense>
          )}

          <Link
            to="/settings"
            className={cn(
              "hidden sm:flex min-h-touch min-w-touch items-center justify-center p-2 rounded-lg transition-colors md:min-h-0 md:min-w-0",
              // `primary-600` keeps 3:1 on `primary-50` in both themes;
              // `primary-400` turns dark in dark mode.
              location.pathname.startsWith("/settings")
                ? "bg-primary-50 text-primary-600"
                : "text-on-muted hover:bg-surface-raised hover:text-on",
            )}
            aria-label={t("navigation.settings", "Settings")}
            aria-current={
              location.pathname.startsWith("/settings") ? "page" : undefined
            }
            title={t("navigation.settings", "Settings")}
          >
            <Settings size={18} />
          </Link>

          <div className="hidden sm:flex items-center gap-1">
            <ThemeToggle />
            <LanguageSelector align="right" />
          </div>

          <UserMenu user={user} onLogout={handleLogout} />
        </div>

        <ConfirmDialog {...confirmDialogProps} />
      </header>

      {/* ── Page Content ─────────────────────────────────────────────── */}
      <main
        id="main-content"
        className={cn(
          // Focused after a route change; a ring around the page says nothing.
          "outline-none",
          // Clears the home indicator and the phone's bottom bar, and a docked
          // right panel's width.
          "pt-14 pb-[env(safe-area-inset-bottom,0px)] pr-[var(--dock-width,0px)]",
          hasBottomBar &&
            "pb-[calc(var(--mobile-nav-height)+env(safe-area-inset-bottom,0px))] md:pb-[env(safe-area-inset-bottom,0px)]",
        )}
      >
        <div
          ref={noticeStripRef}
          className="sticky max-md:static top-[var(--app-bar-height)] z-[var(--z-module-nav)]"
        >
          <DemoNotice />
          <Slot name="global_notifications" />
        </div>
        <div
          className={cn(
            // The scanner fills a phone's screen edge to edge; from `lg:` up it
            // is a page like any other and starts where they do.
            isNopad ? "lg:p-4 2xl:p-6 3xl:p-8" : "p-3 lg:p-4 2xl:p-6 3xl:p-8",
            // A full-height screen subtracts the app bar, notice strip and safe
            // area, or it overflows by their height.
            isNopad &&
              "lg:h-[calc(100dvh-var(--app-bar-height)-var(--app-notice-height,0px)-env(safe-area-inset-bottom,0px))] lg:min-h-[calc(100dvh-var(--app-bar-height)-var(--app-notice-height,0px)-env(safe-area-inset-bottom,0px))] lg:flex lg:flex-col",
            // Below the app bar, and above the phone's bottom bar; `main` pads
            // for it, so counting it twice would scroll short pages.
            hasBottomBar
              ? "min-h-[calc(100dvh-var(--app-bar-height)-var(--mobile-nav-height)-env(safe-area-inset-bottom,0px))] md:min-h-[calc(100dvh-var(--app-bar-height)-env(safe-area-inset-bottom,0px))]"
              : "min-h-[calc(100dvh-var(--app-bar-height)-env(safe-area-inset-bottom,0px))]",
          )}
        >
          {/* With the module list unread, show the outage instead of a
              screen; the header stays for signing out. */}
          {modulesError ? (
            <ModulesUnavailable onRetry={refreshModules} />
          ) : (
            // A screen on its way keeps the shell around it.
            <Suspense fallback={<LoadingSpinner />}>
              <Outlet />
            </Suspense>
          )}
        </div>
      </main>

      {/* ── Mobile Module Nav (rendered at same level as header) ── */}
      {showMobileNav && (
        <MobileModuleNav
          bar={mobileNavItems.bar}
          more={mobileNavItems.more}
          hasBar={mobileNavItems.hasBar}
          isActive={isActive}
          otherModules={otherModuleLinks}
        />
      )}

      <div
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-testid="route-announcement"
      >
        {pageAnnouncement}
      </div>

      {/* Cmd+K palette */}
      <CommandPalette open={cmdOpen} onClose={handleClosePalette} />
    </div>
  );
}
