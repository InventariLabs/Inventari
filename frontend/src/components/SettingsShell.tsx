import { Suspense, useState } from "react";
import { Outlet, NavLink, useNavigate, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import LoadingSpinner from "@/components/LoadingSpinner";
import {
  Settings,
  Boxes,
  Brain,
  Mail,
  History,
  DatabaseBackup,
  KeyRound,
  LayoutGrid,
  ChevronLeft,
  ChevronDown,
  ShieldCheck,
  Info,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { holdsPermission } from "@/hooks/useHasPermission";
import { useAuthStore } from "@/store/authStore";
import { useModules } from "@/contexts/ModulesContext";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useLevelName } from "@/hooks/useLevelName";
import { useNavLeaveGuard } from "@/hooks/useNavLeaveGuard";
import { moduleRegistry, type SettingsSection } from "@/lib/moduleRegistry";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { AccessRefused } from "@/components/ui/AccessRefused";
import { PHONE_QUERY } from "@/components/ui/ActionBar";
import { PageHeader } from "@/components/ui/PageHeader";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import { settingsRoutePermission } from "@/components/settingsAccess";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";

type SidebarItem = {
  label: string;
  to: string;
  exact?: boolean;
  /** A section of the page `to` names, e.g. `#people`; it stands on its own in the list. */
  hash?: string;
  icon: LucideIcon;
};

/** The section of /settings that holds the members and the invitations. */
const PEOPLE_HASH = "#people";

/** Where an entry leads: its page, and the section of it when it names one. */
const destination = (item: SidebarItem) => item.to + (item.hash ?? "");

/** A section entry and its page share a path; the hash tells them apart. */
function isCurrent(
  item: SidebarItem,
  pathActive: boolean,
  location: { pathname: string; hash: string },
): boolean {
  if (item.hash) return pathActive && location.hash === item.hash;
  const onPeople =
    location.pathname === "/settings" && location.hash === PEOPLE_HASH;
  return pathActive && !(item.to === "/settings" && onPeople);
}

type SidebarGroup = {
  label: string | null;
  items: SidebarItem[];
};

function SettingsSidebarItem({ item }: { item: SidebarItem }) {
  const Icon = item.icon;
  const location = useLocation();
  return (
    <NavLink
      to={destination(item)}
      end={item.exact}
      // NavLink matches the path only; a section entry and its page share one.
      aria-current={isCurrent(item, true, location) ? "page" : "false"}
      className={({ isActive }) =>
        cn(
          "flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors w-full max-md:min-h-control-lg md:touch:min-h-touch",
          // Brand tint carries the active state; the label stays neutral so it
          // survives both themes and every product profile's palette.
          isCurrent(item, isActive, location)
            ? "bg-primary-50 text-on font-semibold"
            : "text-on-secondary hover:bg-surface-raised hover:text-on",
        )
      }
    >
      <Icon size={16} className="shrink-0" />
      {/* Wraps rather than truncates: "Organization mod…" next to "Modules"
          reads as the same entry twice. */}
      <span className="min-w-0 break-words">{item.label}</span>
    </NavLink>
  );
}

/**
 * Layout for /settings/*: a sidebar with static sections and module-contributed
 * `settingsSections`.
 */
export default function SettingsShell() {
  const { t } = useTranslation("common");
  const tDyn = makeTDynamic(t);
  const { enabledModules } = useModules();
  const navigate = useNavigate();
  const [headerData, setHeaderData] = useState<PageHeaderData>({});
  const moduleScreenName = useLevelName(headerData.backTo);

  // The sidebar leaves settings forms, so it asks a dirty one like the module
  // tabs.
  const { guardClick, guardNavigate, confirmDialogProps } = useNavLeaveGuard();

  const user = useAuthStore((s) => s.user);
  const location = useLocation();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const isPhone = useMediaQuery(PHONE_QUERY);
  // Drawn once: a menu in both places would open twice.
  const actionsInBar = isPhone && Boolean(headerData.actionsInPhoneBar);
  // One heading at a width: the bar's on a phone, the page header's from `md`.
  const BarTitle = isPhone ? "h1" : "span";

  const moduleSections: Array<SettingsSection & { moduleName: string }> =
    moduleRegistry.getSettingsSections(enabledModules);

  // One answer for the sidebar and the content (see settingsAccess.ts): an
  // entry is listed exactly when the screen behind it would open.
  const opens = (to: string) => {
    const key = settingsRoutePermission(to, moduleSections);
    return key === null || holdsPermission(user, key);
  };
  const isAdmin = holdsPermission(user, "admin:access");
  const deniedKey = settingsRoutePermission(location.pathname, moduleSections);
  // A module's own key is named by the label its section supplies.
  const deniedLabel = moduleSections.find(
    (s) => s.permission === deniedKey,
  )?.permissionLabel;
  // The module store lives outside /settings and guards itself.
  const listed = (item: SidebarItem) =>
    item.to.startsWith("/settings") ? opens(item.to) : isAdmin;

  const allGroups: SidebarGroup[] = [
    {
      label: null,
      items: [
        {
          label: t("settings.tabs.general"),
          to: "/settings",
          exact: true,
          icon: Settings,
        },
        // People gets its own entry: it sits at the foot of General.
        {
          label: t("settings.tabs.people"),
          to: "/settings",
          hash: PEOPLE_HASH,
          exact: true,
          icon: UsersRound,
        },
        {
          label: t("settings.tabs.profile"),
          to: "/settings/profile",
          icon: UserRound,
        },
        {
          label: t("settings.tabs.myModules"),
          to: "/settings/my-modules",
          icon: LayoutGrid,
        },
        {
          label: t("settings.tabs.about"),
          to: "/settings/about",
          icon: Info,
        },
      ],
    },
    {
      label: t("settings.shell.groupAdmin"),
      items: [
        {
          label: t("settings.tabs.modules"),
          to: "/apps",
          icon: Boxes,
        },
        {
          label: t("settings.tabs.email"),
          to: "/settings/email",
          icon: Mail,
        },
        // The whole installation's, so not every organization's administrator's.
        ...(user?.is_superuser
          ? [
              {
                label: t("settings.tabs.signIn"),
                to: "/settings/sign-in",
                icon: KeyRound,
              },
              {
                label: t("settings.tabs.backups"),
                to: "/settings/backups",
                icon: DatabaseBackup,
              },
            ]
          : []),
        {
          label: t("settings.tabs.ai"),
          to: "/settings/ai",
          icon: Brain,
        },
        {
          label: t("settings.tabs.auditLog"),
          to: "/settings/audit-log",
          icon: History,
        },
        {
          label: t("settings.tabs.roles"),
          to: "/settings/roles",
          icon: ShieldCheck,
        },
      ],
    },
    {
      label: t("settings.shell.groupModuleSettings"),
      items: moduleSections.map((s) => ({
        label: tDyn(s.title),
        to: `/settings/${s.path}`,
        icon: s.icon ?? Settings,
      })),
    },
  ];
  // This shell's own menu first: the module store is in it and in no module's.
  const backLabel =
    headerData.backLabel ??
    allGroups
      .flatMap((group) => group.items)
      .find((item) => item.to === headerData.backTo)?.label ??
    moduleScreenName;
  const groups = allGroups
    .map((group) => ({ ...group, items: group.items.filter(listed) }))
    .filter((group) => group.items.length > 0);

  return (
    <div className="flex flex-col md:flex-row min-h-[calc(100dvh-var(--app-bar-height))]">
      {/* Desktop sidebar: the column and its background run as long as the
          page does, while the menu inside it stays on screen. */}
      <aside
        className="hidden md:block w-52 xl:w-64 shrink-0 border-r border-border bg-surface-card"
        onClickCapture={guardClick}
      >
        <div className="sticky top-[calc(var(--app-bar-height)+var(--app-notice-height,0px))] max-h-[calc(100dvh-var(--app-bar-height)-var(--app-notice-height,0px))] overflow-y-auto p-3 space-y-4">
          {/* Back + title */}
          <div className="flex items-center gap-1.5 px-1 pt-1">
            <Button
              variant="ghost"
              onClick={() => guardNavigate(() => navigate("/"))}
              aria-label={t("actions.back")}
              className="p-1.5 rounded-lg shrink-0"
            >
              <ChevronLeft size={16} />
            </Button>
            <span className="text-sm font-semibold text-on truncate">
              {t("settings.title")}
            </span>
          </div>

          {/* Navigation groups */}
          {groups.map((group, gi) => (
            <div key={gi} className="space-y-0.5">
              {group.label && (
                <p className="px-3 pb-0.5 text-[10px] font-medium uppercase tracking-widest text-on-muted select-none">
                  {group.label}
                </p>
              )}
              {group.items.map((item) => (
                <SettingsSidebarItem key={destination(item)} item={item} />
              ))}
            </div>
          ))}
        </div>
      </aside>

      {/* Mobile top bar — shows current section + opens nav sheet */}
      {(() => {
        const allItems = groups.flatMap((g) => g.items);
        const active = allItems.find((item) =>
          isCurrent(
            item,
            item.exact
              ? location.pathname === item.to
              : location.pathname.startsWith(item.to) &&
                  item.to !== "/settings",
            location,
          ),
        );
        // The bar is the phone's page title: the page's own name, or a section's;
        // an unlisted page (`/settings/modules/:name`) is not "General".
        const activeLabel =
          (active?.hash ? null : headerData.title) ||
          active?.label ||
          t("settings.title");
        const ActiveIcon = active?.icon ?? Settings;

        return (
          <>
            <div className="md:hidden -mt-3 flex items-center gap-2 px-3 h-control border-b border-border bg-surface-card sticky top-[calc(var(--app-bar-height)+var(--app-notice-height,0px))] z-[var(--z-module-nav)] w-full shrink-0">
              {/* `size="icon"` gives the chevron a 44px target, which reaches
                  4px past the bar above and below. */}
              <Button
                variant="ghost"
                size="icon"
                onClick={() => guardNavigate(() => navigate("/"))}
                aria-label={t("actions.back")}
                className="shrink-0"
              >
                <ChevronLeft size={16} />
              </Button>

              <BarTitle className="flex-1 min-w-0">
                <Button
                  size="content"
                  variant="ghost"
                  onClick={() => setMobileNavOpen(true)}
                  className="hit-y w-full justify-start gap-2 min-w-0 min-h-control px-2 py-1.5 rounded-lg transition-colors"
                  aria-haspopup="dialog"
                >
                  <ActiveIcon size={16} className="shrink-0 text-primary-600" />
                  <span className="text-lg font-semibold text-on truncate flex-1 text-left">
                    {activeLabel}
                  </span>
                  <ChevronDown size={14} className="shrink-0 text-on-muted" />
                </Button>
              </BarTitle>
              {actionsInBar && headerData.actions}
            </div>

            {/* The shared `Sheet` brings role, focus trap, scroll lock and
                Escape. */}
            <Sheet
              open={mobileNavOpen}
              onClose={() => setMobileNavOpen(false)}
              zIndex="modal-nested"
              aria-label={t("settings.title")}
            >
              <SheetHeader
                title={t("settings.title")}
                onClose={() => setMobileNavOpen(false)}
              />

              {/* Nav groups */}
              <SheetBody className="p-3 space-y-4 pb-8">
                {groups.map((group, gi) => (
                  <div key={gi} className="space-y-0.5">
                    {group.label && (
                      <p className="px-3 pb-1 text-[10px] font-medium uppercase tracking-widest text-on-muted select-none">
                        {group.label}
                      </p>
                    )}
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive = isCurrent(
                        item,
                        item.exact
                          ? location.pathname === item.to
                          : location.pathname.startsWith(item.to),
                        location,
                      );
                      return (
                        <NavLink
                          key={destination(item)}
                          to={destination(item)}
                          end={item.exact}
                          // NavLink matches the path only; see the sidebar.
                          aria-current={isActive ? "page" : "false"}
                          onClick={(e) => {
                            e.preventDefault();
                            // Close the sheet whether the reader leaves or stays. A section
                            // of the current page is not an exit.
                            setMobileNavOpen(false);
                            // A section of the page the reader is on is not
                            // an exit, as for the sidebar's links.
                            if (item.to === location.pathname) {
                              navigate(destination(item));
                              return;
                            }
                            guardNavigate(() => navigate(destination(item)));
                          }}
                          className={cn(
                            "flex items-center gap-3 px-3 py-3 rounded-xl text-sm font-medium transition-colors",
                            isActive
                              ? "bg-primary-50 text-on font-semibold"
                              : "text-on-secondary hover:bg-surface-raised hover:text-on",
                          )}
                        >
                          <Icon size={17} className="shrink-0" />
                          <span>{item.label}</span>
                        </NavLink>
                      );
                    })}
                  </div>
                ))}
              </SheetBody>
            </Sheet>
          </>
        );
      })()}

      {/* Content */}
      <div className="flex-1 min-w-0">
        <PageHeaderContext.Provider
          value={{ data: headerData, setHeader: setHeaderData }}
        >
          {/* Page header — rendered by SettingsShell, consistent across all sub-pages */}
          <PageHeader
            title={headerData.title}
            subtitle={headerData.subtitle}
            subtitleOnPhone={headerData.subtitleOnPhone}
            actions={actionsInBar ? undefined : headerData.actions}
            backTo={headerData.backTo}
            backLabel={backLabel}
            parent={headerData.parent}
            statusBadge={headerData.statusBadge}
            steps={headerData.steps}
            // Below `md:` the bar above is the title.
            titleElsewhere={isPhone}
            className="sm:px-4 lg:px-6 pt-3 md:pt-6 pb-2"
          />
          <div className="px-0 sm:px-4 lg:px-6 pb-8 max-w-[1920px]">
            {/* A refusal is stated, not a silent redirect (see
                settingsAccess.ts). */}
            {deniedKey !== null && !holdsPermission(user, deniedKey) ? (
              <AccessRefused
                permission={deniedKey}
                permissionLabel={deniedLabel}
              />
            ) : (
              <Suspense fallback={<LoadingSpinner />}>
                <Outlet />
              </Suspense>
            )}
          </div>
        </PageHeaderContext.Provider>
      </div>

      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}
