import { useEffect, useMemo, useState, Suspense, useCallback } from "react";
import { Outlet, Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  moduleRegistry,
  applyNavOverrides,
  findActiveNavItem,
  type ModuleNavItem,
} from "@/lib/moduleRegistry";
import { useModules } from "@/contexts/ModulesContext";
import { holdsPermission } from "@/hooks/useHasPermission";
import { useRoleCheck } from "@/hooks/useHasRole";
import { useAuthStore } from "@/store/authStore";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { isNopadRoute } from "@/lib/nopadRoutes";
import { cn } from "@/lib/utils";
import LoadingSpinner from "@/components/LoadingSpinner";
import { FocusBackgroundFeatures } from "@/components/shell/FocusBackgroundFeatures";
import { PageHeader } from "@/components/ui/PageHeader";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ScrollRow } from "@/components/ui/ScrollRow";
import { useLevelName } from "@/hooks/useLevelName";
import { useNavLeaveGuard } from "@/hooks/useNavLeaveGuard";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";

interface ModuleShellProps {
  moduleName: string;
}

/** The heading the shell draws: the page's own title, else the section's, and
 * none at all on a page that draws it itself. */
function shellTitle(header: PageHeaderData, section: string) {
  return header.untitled ? "" : header.title || section;
}

/** Under a finger the link to the level above takes the header's inset, as the
 * menu's own margin already parts them: a phone held sideways is 390px high. */
function headerInset(header: PageHeaderData, underMenu: boolean) {
  const link = header.parent ?? header.backTo;
  return underMenu && link ? "sm:touch:pt-0" : undefined;
}

export default function ModuleShell({ moduleName }: ModuleShellProps) {
  const { t } = useTranslation("common");
  const tDyn = makeTDynamic(t);
  const location = useLocation();
  const [headerData, setHeaderData] = useState<PageHeaderData>({});
  const backLabel = useLevelName(headerData.backTo, headerData.backLabel);
  const { enabledModules, focusModule } = useModules();
  const canSee = useRoleCheck();
  const user = useAuthStore((s) => s.user);
  // A form holding unsaved work asks before the module tabs throw it away.
  // The link to the level above is guarded inside PageHeader.
  const { guardClick, confirmDialogProps } = useNavLeaveGuard();

  // As in AppShell: the route's own module, except a core section the focus
  // module adopted takes its banner, tabs and theme.
  const shellModule = moduleRegistry.getShellModule(
    location.pathname,
    enabledModules,
    focusModule,
  );
  const effectiveModuleName = shellModule?.name ?? moduleName;

  const moduleNav = moduleRegistry.getModuleNav(effectiveModuleName);
  const mod = moduleRegistry.getModule(effectiveModuleName);

  useEffect(() => {
    const cssVars = mod?.theme?.cssVariables;
    if (!cssVars) return;
    const root = document.documentElement;
    const originals: Record<string, string> = {};
    Object.entries(cssVars).forEach(([varName, value]) => {
      originals[varName] = root.style.getPropertyValue(varName) ?? "";
      root.style.setProperty(varName, value);
    });
    return () => {
      Object.entries(originals).forEach(([varName, original]) => {
        if (original === "") {
          root.style.removeProperty(varName);
        } else {
          root.style.setProperty(varName, original);
        }
      });
    };
  }, [mod?.theme?.cssVariables]);

  useEffect(() => {
    document.documentElement.dataset.module = effectiveModuleName;
    return () => {
      delete document.documentElement.dataset.module;
    };
  }, [effectiveModuleName]);

  const navOverrides = useMemo(
    () => moduleRegistry.getNavOverrides(enabledModules),
    [enabledModules],
  );

  const sortedItems: ModuleNavItem[] = useMemo(() => {
    if (!moduleNav) return [];
    // Without a registry entry the module's own items are all there is.
    const items = mod
      ? moduleRegistry.getShellNavItems(mod, focusModule)
      : moduleNav.items;
    return applyNavOverrides(items, navOverrides)
      .filter((item) => canSee(item.roles))
      .filter(
        (item) => !item.permission || holdsPermission(user, item.permission),
      )
      .filter(
        (item) =>
          !item.requiresModules ||
          item.requiresModules.some((name) => enabledModules.includes(name)),
      )
      .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }, [moduleNav, mod, focusModule, navOverrides, canSee, user, enabledModules]);

  const desktopItems = useMemo(
    () => sortedItems.filter((item) => item.showOnDesktop !== false),
    [sortedItems],
  );

  const showNavBar = desktopItems.length > 1;

  const activeItem = useMemo(
    () =>
      findActiveNavItem(
        location.pathname,
        // Every declared tab, gated or not: the page of one the reader is not
        // shown would otherwise light the base tab instead.
        mod
          ? moduleRegistry.getShellNavItems(mod, focusModule)
          : (moduleNav?.items ?? []),
        moduleNav?.basePath,
      ),
    [mod, focusModule, moduleNav, location.pathname],
  );

  // Below the page title, the screen fills what the shell left instead of
  // adding its own viewport-sized height to the stack above it.
  const fillsHeight = isNopadRoute(location.pathname);

  const isActive = useCallback(
    (path: string) => activeItem?.path === path,
    [activeItem],
  );

  /**
   * The nav item whose own page this is, by exact path: the tab underline follows
   * the prefix, but the header title and subtitle describe that screen only.
   * Nested screens set their own header or none.
   */
  const exactItem = useMemo(
    () => sortedItems.find((item) => location.pathname === item.path),
    [sortedItems, location.pathname],
  );

  // What a page that never mounted is called: the tab it belongs to, which
  // `exactItem` misses for a nested screen and for a tab the role is not shown.
  const section =
    sortedItems.find((item) => item.path === activeItem?.path) ?? activeItem;

  if (!moduleNav) {
    return <Outlet />;
  }

  return (
    <PageHeaderContext.Provider
      value={{ data: headerData, setHeader: setHeaderData }}
    >
      {showNavBar ? (
        <nav
          aria-label={t("navigation.moduleNavigation")}
          onClickCapture={guardClick}
          className="hidden md:block px-3 lg:px-4 2xl:px-6 3xl:px-8 -mx-3 lg:-mx-4 2xl:-mx-6 3xl:-mx-8 -mt-3 lg:-mt-4 2xl:-mt-6 3xl:-mt-8 mb-4 md:mb-6 border-t border-b border-border touch:border-y-0 touch:shadow-[inset_0_1px_rgb(var(--border-default)),inset_0_-1px_rgb(var(--border-default))] bg-surface-card sticky top-[calc(var(--app-bar-height)+var(--app-notice-height,0px))] z-[var(--z-module-nav)] h-touch"
        >
          {/* The inner row scrolls, not the bar, whose borders a mask would
              fade. On touch the links fill the bar's 44px, so the lines are
              shadows and the row is taller than the bar by the track padding. */}
          <ScrollRow
            containerClassName="h-full touch:flow-root"
            className="flex items-center gap-0.5 h-full touch:h-[calc(100%+0.5rem)]"
          >
            {desktopItems.map((item) => {
              const active = isActive(item.path);
              const Icon = item.icon;
              const Badge = item.Badge;
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  className={cn(
                    "flex shrink-0 items-center gap-2 px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap border-b-2 -mb-px -outline-offset-2 touch:mb-0 touch:min-h-touch",
                    // Underline and weight mark "active"; the label stays neutral,
                    // as profiles repaint `primary-*` and contrast cannot be kept.
                    active
                      ? "text-on font-semibold border-primary-600"
                      : "text-on-secondary hover:text-on hover:bg-surface-raised/50 border-transparent",
                  )}
                  aria-current={active ? "page" : undefined}
                >
                  <Icon size={16} />
                  <span>{tDyn(item.labelKey)}</span>
                  {Badge && <Badge />}
                </Link>
              );
            })}
          </ScrollRow>
        </nav>
      ) : null}

      <PageHeader
        title={shellTitle(
          headerData,
          tDyn(exactItem?.titleKey ?? exactItem?.labelKey ?? ""),
        )}
        subtitle={headerData.subtitle || tDyn(exactItem?.subtitleKey ?? "")}
        actions={
          effectiveModuleName === focusModule ? (
            <FocusBackgroundFeatures key={focusModule} moduleName={focusModule}>
              {headerData.actions}
            </FocusBackgroundFeatures>
          ) : (
            headerData.actions
          )
        }
        subtitleOnPhone={
          headerData.subtitleOnPhone ?? exactItem?.subtitleOnPhone
        }
        backTo={headerData.backTo}
        backLabel={backLabel}
        parent={headerData.parent}
        statusBadge={headerData.statusBadge}
        steps={headerData.steps}
        // No side padding below `md`: AppShell already pads the page.
        className={cn(
          "md:px-4 lg:px-6 pt-1 md:pt-6 pb-2 max-w-[1920px] mx-auto w-full",
          headerInset(headerData, showNavBar),
        )}
      />

      <div
        className={cn(
          "md:px-4 lg:px-6 max-w-[1920px] mx-auto pb-8",
          fillsHeight &&
            "lg:flex lg:flex-col lg:flex-1 lg:min-h-0 lg:w-full lg:pb-0",
        )}
      >
        <Suspense fallback={<LoadingSpinner />}>
          <Outlet
            context={section && tDyn(section.titleKey ?? section.labelKey)}
          />
        </Suspense>
      </div>

      <ConfirmDialog {...confirmDialogProps} />
    </PageHeaderContext.Provider>
  );
}
