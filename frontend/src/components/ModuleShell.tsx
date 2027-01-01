import {
  useEffect,
  useMemo,
  useState,
  Suspense,
  type MouseEventHandler,
} from "react";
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
 * menu's own margin already parts them. A phone held sideways is 390px high:
 * there the header also moves 8px up into that margin, from `md:` up where the
 * menu is drawn. It takes `-mt-4` to do so, as the link's own -8px collapses
 * with it. */
function headerInset(header: PageHeaderData, underMenu: boolean) {
  const link = header.parent ?? header.backTo;
  return underMenu && link
    ? "sm:touch:pt-0 md:touch:[@media(max-height:500px)]:-mt-4"
    : undefined;
}

interface ModuleMenuProps {
  items: ModuleNavItem[];
  openItem: ModuleNavItem | undefined;
  /** Whether the page has padding on every width; the scanner's has none below `lg:`. */
  padded: boolean;
  onClickCapture: MouseEventHandler;
}

/** The row of a module's screens under the app bar, from `md:` up. */
function ModuleMenu({
  items,
  openItem,
  padded,
  onClickCapture,
}: ModuleMenuProps) {
  const { t } = useTranslation("common");
  const tDyn = makeTDynamic(t);
  return (
    <nav
      // AppShell drops the line under its bar while this is on the page.
      data-module-nav=""
      aria-label={t("navigation.moduleNavigation")}
      onClickCapture={onClickCapture}
      className={cn(
        // Level with the logo: the page's padding is taken back and the app
        // bar's is given instead.
        "hidden md:flex items-center px-3 lg:px-4 lg:-mx-4 2xl:-mx-6 3xl:-mx-8 lg:-mt-4 2xl:-mt-6 3xl:-mt-8 mb-4 md:mb-6 border-b border-border bg-surface-card sticky top-[calc(var(--app-bar-height)+var(--app-notice-height,0px))] z-[var(--z-module-nav)] h-[var(--module-nav-height)]",
        padded && "-mx-3 -mt-3",
      )}
    >
      <ScrollRow
        containerClassName="w-fit max-w-full rounded-xl bg-surface-raised"
        className="flex items-center gap-0.5 m-0 p-0.5 touch:p-0"
      >
        {items.map((item) => {
          const active = item.path === openItem?.path;
          const Icon = item.icon;
          const Badge = item.Badge;
          return (
            <Link
              key={item.path}
              to={item.path}
              className={cn(
                "flex shrink-0 items-center gap-2 h-8 px-3 rounded-lg text-sm font-medium transition-colors whitespace-nowrap -outline-offset-2 touch:h-touch touch:min-w-touch",
                // The look of an open tab. The label stays neutral, as
                // profiles repaint `primary-*` and contrast cannot be kept.
                active
                  ? "bg-surface-card text-on font-semibold shadow-sm ring-1 ring-border touch:ring-inset"
                  : "text-on-secondary hover:text-on hover:bg-surface-card/50",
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
  );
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

  /**
   * The nav item whose own page this is, by exact path: the open tab follows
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
        <ModuleMenu
          items={desktopItems}
          openItem={activeItem}
          padded={!fillsHeight}
          onClickCapture={guardClick}
        />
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
