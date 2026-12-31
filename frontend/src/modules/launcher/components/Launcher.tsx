import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  Clock,
  LayoutGrid,
  Star,
  Briefcase,
  BarChart3,
  Plug,
  Receipt,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { DndContext, closestCenter, type DragEndEvent } from "@dnd-kit/core";
import {
  SortableContext,
  rectSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useModules } from "@/contexts/ModulesContext";
import { useAuthStore } from "@/store/authStore";
import { holdsPermission, useHasPermission } from "@/hooks/useHasPermission";
import { moduleRegistry, type FrontendModule } from "@/lib/moduleRegistry";
import { getRecentItems, RECENT_ITEMS_SCOPE } from "@/lib/recentItems";
import { ModuleTile } from "./ModuleTile";
import { ActionItemsFeed } from "./ActionItemsFeed";
import { ActiveProfilePill } from "./ActiveProfilePill";
import { useLauncherGreeting } from "../hooks/useLauncherGreeting";
import { useTileOrder, useSavedTileOrder } from "../hooks/useTileOrder";
import { resolveProfileCategories } from "../hooks/useProfileCategories";
import { useOrganization } from "@/modules/settings/hooks/useOrganization";
import { useOrderEntry } from "@/modules/settings/hooks/useOrderEntry";
import { WorkspaceModeUnread } from "@/modules/settings/components/WorkspaceModeUnread";
import { useProfiles } from "@/modules/onboarding/moduleApi";
import type { LauncherCategory } from "@/types";
import { cn } from "@/lib/utils";
import { DND_LABEL, useDndA11y, useDndSensors } from "@/lib/dndA11y";
import { makeTDynamic } from "@/lib/i18nHelpers";

const SECTION_ORDER: LauncherCategory[] = [
  "core",
  "business",
  "analytics",
  "integrations",
  "system",
];

const SECTION_ICONS: Record<LauncherCategory, LucideIcon> = {
  core: Star,
  business: Briefcase,
  analytics: BarChart3,
  integrations: Plug,
  system: Settings,
};

/**
 * Headings show only when sections average at least this many tiles: a fresh
 * organization has four tiles over three headings, which would read as fragments.
 */
const MIN_TILES_PER_SECTION = 2;

/** Storage key for the single grid shown when the launcher is not grouped. */
const UNGROUPED_KEY = "all";

function isLauncherCategory(value: unknown): value is LauncherCategory {
  return (
    value === "core" ||
    value === "business" ||
    value === "analytics" ||
    value === "integrations" ||
    value === "system"
  );
}

type TileStatus = ReturnType<NonNullable<FrontendModule["useStatusBadge"]>>;

/**
 * The status a tile shows, asked only for a role holding the read the module names for
 * it (`statusBadgePermission`). Every enabled module has a tile, so for a role without
 * that read a certain 403 would show as a failure.
 *
 * The badge hook runs in a component of its own, so a change of rights mounts or drops
 * it instead of changing the hooks one component calls.
 */
function WithTileStatus({
  module,
  children,
}: {
  module: FrontendModule;
  children: (badge: TileStatus) => ReactNode;
}) {
  const user = useAuthStore((s) => s.user);
  const key = module.statusBadgePermission;
  const mayAsk = key === undefined || holdsPermission(user, key);
  if (!module.useStatusBadge || !mayAsk) return <>{children(null)}</>;
  return (
    <AskedTileStatus useStatusBadge={module.useStatusBadge}>
      {children}
    </AskedTileStatus>
  );
}

function AskedTileStatus({
  useStatusBadge,
  children,
}: {
  useStatusBadge: NonNullable<FrontendModule["useStatusBadge"]>;
  children: (badge: TileStatus) => ReactNode;
}) {
  return <>{children(useStatusBadge())}</>;
}

function SortableTile({ module }: { module: FrontendModule }) {
  // The drag announcement reads this label, so it carries the tile's visible words, not
  // the module's machine name.
  const tDyn = makeTDynamic(useTranslation("common").t);
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: module.name,
    data: { [DND_LABEL]: tDyn(module.launcher!.displayName) },
    // The handle stays a link; the default `role="button"` would announce it as a
    // button.
    attributes: { role: "link" },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? "var(--z-sticky)" : undefined,
  };

  // The attributes and the listeners share one node, the link: split across two, the
  // node announced as "sortable, press the space bar" would not react to it. The `<li>`
  // only moves and stays a list item.
  return (
    <li ref={setNodeRef} style={style}>
      <WithTileStatus module={module}>
        {(badge) => (
          <ModuleTile
            module={module}
            statusBadge={badge}
            sortable
            {...attributes}
            {...listeners}
          />
        )}
      </WithTileStatus>
    </li>
  );
}

/**
 * The tile without the sortable wiring, for the mobile grid, which has no drag context:
 * `useSortable` outside a `DndContext` still stamps the item with
 * `aria-roledescription="sortable"` and an `aria-describedby` that points at nothing.
 */
function StaticTile({ module }: { module: FrontendModule }) {
  return (
    <li>
      <WithTileStatus module={module}>
        {(badge) => <ModuleTile module={module} statusBadge={badge} />}
      </WithTileStatus>
    </li>
  );
}

/** Category label with icon, hidden on mobile. */
function SectionHeader({
  icon: Icon,
  label,
}: {
  icon: LucideIcon;
  label: string;
}) {
  return (
    <h2 className="hidden md:flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-on-muted mb-3 mt-4 md:mt-6 first:mt-0">
      <Icon size={14} strokeWidth={2} />
      {label}
    </h2>
  );
}

/**
 * The home page's module selector. Mobile: one flat icon grid. Desktop: grouped by
 * category, with drag-and-drop within each section, or one grid when there are too few
 * tiles to group. Both show the arrangement the desktop grid persists.
 */
export default function Launcher() {
  const { t } = useTranslation(["launcher", "common"]);
  const { enabledModules, hiddenModules } = useModules();
  const { user } = useAuthStore();
  const { data: org } = useOrganization();
  const profilesQuery = useProfiles();
  const profiles = profilesQuery.data;
  // The workspace mode renames the shell and regroups the tiles, so when it cannot be
  // read the page says so instead of showing another grouping.
  const profileUnread =
    Boolean(org?.active_profile_id) && !profiles && profilesQuery.isError;

  // Focus mode hides every module except the focused one from the grid.
  const allModules = moduleRegistry.getVisibleModules(
    enabledModules,
    hiddenModules,
  );

  // Null while no profile is set: the modules' default categories apply.
  const activeProfile =
    profiles?.find((p) => p.id === org?.active_profile_id) ?? null;

  // Group modules by category — profile override wins when present.
  const categoryMap = resolveProfileCategories(allModules, activeProfile);
  const grouped: Record<string, FrontendModule[]> = {};
  for (const mod of allModules) {
    const cat = isLauncherCategory(categoryMap[mod.name])
      ? categoryMap[mod.name]
      : "business";
    if (!grouped[cat]) grouped[cat] = [];
    grouped[cat].push(mod);
  }

  const sections = SECTION_ORDER.filter((cat) => grouped[cat]?.length);
  const isGrouped =
    !profileUnread &&
    sections.length >= 2 &&
    allModules.length >= sections.length * MIN_TILES_PER_SECTION;

  // Section order orders the headings when grouped and the single grid when not.
  const inSectionOrder = sections.flatMap((cat) => grouped[cat]);

  const readOrder = useSavedTileOrder();
  const byName = new Map(allModules.map((mod) => [mod.name, mod]));
  const resolve = (names: string[]) =>
    names
      .map((name) => byName.get(name))
      .filter((mod): mod is FrontendModule => mod !== undefined);

  const mobileModules = isGrouped
    ? sections.flatMap((cat) =>
        resolve(
          readOrder(
            grouped[cat].map((mod) => mod.name),
            cat,
          ),
        ),
      )
    : resolve(
        readOrder(
          inSectionOrder.map((mod) => mod.name),
          UNGROUPED_KEY,
        ),
      );

  const userId = user?.id ? String(user.id) : null;
  // Leaves out modules since switched off or hidden by focus mode: their links would be
  // refused, and no tile here carries their name.
  const recentItems = (
    userId ? getRecentItems(userId, RECENT_ITEMS_SCOPE) : []
  ).filter(
    (item) =>
      enabledModules.includes(item.module) &&
      !hiddenModules.includes(item.module),
  );
  // Visits are stored under the technical module name; show the tile's name, as the
  // command palette does.
  const tDyn = makeTDynamic(t);
  const recentModuleName = (technicalName: string): string => {
    const tile = allModules.find((mod) => mod.name === technicalName)?.launcher;
    return tile ? tDyn(tile.displayName) : technicalName;
  };

  const isAdmin = useHasPermission("admin:access");
  const greeting = useLauncherGreeting();

  return (
    <div className="max-w-screen-2xl mx-auto space-y-4 md:space-y-6 pb-32 max-md:-mt-1 md:pt-2">
      {/* ── Header ─────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-on">{greeting.title}</h1>
          <p className="text-sm text-on-muted mt-0.5">{greeting.subtitle}</p>
        </div>
        {profileUnread ? (
          <WorkspaceModeUnread
            error={profilesQuery.error}
            onRetry={() => void profilesQuery.refetch()}
          />
        ) : (
          <ActiveProfilePill />
        )}
      </div>

      {/* ── Main content: modules + sidebar ────────────────────── */}
      <div className="flex flex-col md:flex-row gap-4 md:gap-6">
        {/* Module sections */}
        <section
          aria-labelledby="launcher-modules-heading"
          className="flex-[3] min-w-0"
        >
          <h2 id="launcher-modules-heading" className="sr-only">
            {t("common:navigation.modules", "Modules")}
          </h2>

          {/* Mobile: flat grid, in the arrangement the desktop grid persists */}
          <div className="md:hidden">
            <ul role="list" className="grid grid-cols-4 sm:grid-cols-5 gap-1">
              {mobileModules.map((mod) => (
                <StaticTile key={mod.name} module={mod} />
              ))}
              {isAdmin && <AdminTiles />}
            </ul>
          </div>

          {/* Desktop: grouped by category with per-section D&D */}
          <div className="hidden md:block">
            {isGrouped ? (
              sections.map((cat) => (
                <CategorySection
                  key={cat}
                  category={cat}
                  modules={grouped[cat]}
                  header={
                    <SectionHeader
                      icon={SECTION_ICONS[cat]}
                      label={t(`launcher:sections.${cat}`, cat)}
                    />
                  }
                  renderBrowseAtEnd={
                    isAdmin && cat === sections[sections.length - 1]
                  }
                />
              ))
            ) : (
              <CategorySection
                category={UNGROUPED_KEY}
                modules={inSectionOrder}
                header={null}
                renderBrowseAtEnd={isAdmin}
              />
            )}
          </div>
        </section>

        {/* Action items and recent items. `empty:hidden` gives the fixed-width
            column back to the grid when there is nothing to show. */}
        <aside
          data-testid="launcher-sidebar"
          className="md:w-80 lg:w-96 shrink-0 space-y-4 empty:hidden"
        >
          <ActionItemsFeed />
          {recentItems.length > 0 && (
            <section aria-labelledby="launcher-recent-heading">
              <h2
                id="launcher-recent-heading"
                className="flex items-center gap-2 text-sm font-semibold text-on-secondary mb-3"
              >
                <Clock size={15} />
                {t("launcher:launcher.recentItems", "Recently visited")}
              </h2>
              <ul className="space-y-1">
                {recentItems.slice(0, 5).map((item) => {
                  const moduleName = recentModuleName(item.module);
                  return (
                    <li key={item.id}>
                      <Link
                        to={item.path}
                        className="flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-surface-raised transition-colors text-sm text-on"
                      >
                        <span className="w-6 h-6 rounded-lg bg-surface-raised flex items-center justify-center shrink-0">
                          <span className="text-[10px] font-medium text-on-muted uppercase">
                            {moduleName[0]}
                          </span>
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block truncate">{item.title}</span>
                          {item.detail && (
                            <span className="block truncate text-xs text-on-muted">
                              {item.detail}
                            </span>
                          )}
                        </span>
                        <span className="text-[10px] text-on-muted shrink-0">
                          {moduleName}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

/**
 * One category's tiles in a DnD context of their own: modules sort only within their
 * category.
 */
function CategorySection({
  category,
  modules,
  header,
  renderBrowseAtEnd,
}: {
  category: string;
  modules: FrontendModule[];
  header: React.ReactNode;
  renderBrowseAtEnd: boolean;
}) {
  const moduleNames = modules.map((m) => m.name);
  const { order, reorder } = useTileOrder(moduleNames, category);

  const ordered = order
    .map((name) => modules.find((m) => m.name === name))
    .filter((m): m is FrontendModule => m !== undefined);

  const sensors = useDndSensors(8, true);
  const dndA11y = useDndA11y();

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const fromIdx = order.indexOf(String(active.id));
    const toIdx = order.indexOf(String(over.id));
    if (fromIdx !== -1 && toIdx !== -1) {
      reorder(fromIdx, toIdx);
    }
  }

  return (
    <>
      {header}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
        accessibility={dndA11y}
      >
        <SortableContext items={order} strategy={rectSortingStrategy}>
          <ul
            role="list"
            className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4"
          >
            {ordered.map((mod) => (
              <SortableTile key={mod.name} module={mod} />
            ))}
            {renderBrowseAtEnd && <AdminTiles />}
          </ul>
        </SortableContext>
      </DndContext>
    </>
  );
}

/**
 * What closes an administrator's grid: taking an order while Sales is still off, and
 * the module store.
 */
function AdminTiles() {
  const { t } = useTranslation("launcher");
  const order = useOrderEntry();
  return (
    <>
      {order?.switchOn && (
        <li>
          <DashedTile
            to={order.to}
            icon={Receipt}
            label={t("launcher:launcher.takeOrder")}
          />
        </li>
      )}
      <li>
        <DashedTile
          to="/apps"
          icon={LayoutGrid}
          label={t("launcher:launcher.browseApps")}
        />
      </li>
    </>
  );
}

/** A non-sortable tile at the end of the grid; the dashed border sets it apart. */
function DashedTile({
  to,
  icon: Icon,
  label,
}: {
  to: string;
  icon: LucideIcon;
  label: string;
}) {
  return (
    <Link
      to={to}
      className={cn(
        "relative block rounded-2xl md:h-full md:rounded-xl",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
      )}
    >
      {/* Mobile */}
      <div
        className={cn(
          "md:hidden flex flex-col items-center gap-1.5 pt-3 pb-2.5 rounded-2xl",
          "border border-dashed border-border hover:bg-surface-raised active:scale-95 transition-all duration-150",
        )}
      >
        <div className="w-12 h-12 rounded-[14px] flex items-center justify-center">
          <Icon size={22} strokeWidth={1.75} className="text-on-muted" />
        </div>
        <span className="text-xs font-medium text-center leading-tight line-clamp-2 w-full hyphens-auto break-words text-on-muted">
          {label}
        </span>
      </div>

      {/* Desktop */}
      <div
        className={cn(
          "hidden md:flex h-full flex-col items-center text-center p-5 rounded-xl min-h-[180px] justify-center gap-3",
          "bg-surface-card border border-dashed border-border",
          "hover:bg-surface-raised hover:border-primary-300",
          "active:scale-[0.98] transition-all duration-200",
        )}
      >
        <div className="w-14 h-14 rounded-2xl flex items-center justify-center bg-surface-raised border border-dashed border-border">
          <Icon size={28} strokeWidth={1.75} className="text-on-muted" />
        </div>
        <span className="text-sm font-semibold text-on leading-tight">
          {label}
        </span>
      </div>
    </Link>
  );
}
