import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { LayoutGrid, Scale, Settings, Trash2, Zap } from "lucide-react";
import { useHasPermission } from "@/hooks/useHasPermission";
import { ScrollRow } from "@/components/ui/ScrollRow";
import { cn } from "@/lib/utils";

// `to:` rather than `path:` — this is a list of links, and that is the shape
// the route-reachability gate reads. There is no inventory report tab:
// grouping and whole-set sums live on the products list itself.
const STATS_TABS = [
  {
    to: "/inventory/stats",
    icon: LayoutGrid,
    labelKey: "stats:tabs.overview",
  },
  {
    to: "/inventory/stats/analytics",
    icon: Zap,
    labelKey: "stats:tabs.analytics",
  },
  // Not gated on the analytics toggle: what went in the bin is a question a
  // household asks, and it is answered without any history to forecast from.
  {
    to: "/inventory/stats/waste",
    icon: Trash2,
    labelKey: "stats:tabs.waste",
  },
  // Not gated on the analytics toggle: this is a data-integrity report, not
  // a business metric, and it is where the scheduled drift warning sends the
  // reader. An organization with analytics switched off still gets the
  // warning, so the screen behind it has to exist.
  {
    to: "/inventory/stats/reconciliation",
    icon: Scale,
    labelKey: "stats:tabs.reconciliation",
  },
];

/** The statistics screens' own navigation, with the way to their settings. */
export default function StatsTabs({
  analyticsEnabled,
}: {
  analyticsEnabled: boolean;
}) {
  const { t } = useTranslation(["stats", "common"]);
  const location = useLocation();
  // The settings screen behind the link below is administrator-only
  // (settingsAccess), so the link shows only to those it lets in.
  const isAdmin = useHasPermission("admin:access");

  return (
    <nav className="flex items-center gap-0.5 border-b border-border -mx-3 md:-mx-4 lg:-mx-6 px-3 md:px-4 lg:px-6 -mt-1 pb-0">
      {/* One line that scrolls where a phone cannot show every tab. The module
          settings link stands outside it, so no number of tabs moves it. */}
      <ScrollRow
        containerClassName="flex-1"
        className="flex items-center gap-0.5"
      >
        {STATS_TABS.filter(
          (tab) => tab.to !== "/inventory/stats/analytics" || analyticsEnabled,
        ).map((tab) => {
          const active =
            tab.to === "/inventory/stats"
              ? location.pathname === tab.to
              : location.pathname.startsWith(tab.to);
          const Icon = tab.icon;
          return (
            <Link
              key={tab.to}
              to={tab.to}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex shrink-0 items-center gap-2 px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap border-b-2 -mb-px touch:min-h-touch",
                active
                  ? "font-semibold text-primary-700 border-primary-600"
                  : "text-on-secondary hover:text-on hover:bg-surface-raised/50 border-transparent",
              )}
            >
              <Icon size={16} className="hidden sm:block" />
              <span>{t(tab.labelKey)}</span>
            </Link>
          );
        })}
      </ScrollRow>
      {isAdmin && (
        <Link
          to="/settings/modules/stats"
          // Icon only on a phone: the words took 130 of 360 px and left the
          // tabs one and a half in view, the third one off the screen.
          aria-label={t("common:settings.moduleSettings.open")}
          title={t("common:settings.moduleSettings.open")}
          className="ml-auto inline-flex h-touch min-w-touch shrink-0 items-center justify-center gap-1 whitespace-nowrap text-sm text-on-secondary hover:text-on sm:-mb-px sm:h-auto sm:min-w-0 sm:justify-start sm:border-b-2 sm:border-transparent sm:py-2 sm:pl-2"
        >
          <Settings size={14} />
          <span className="hidden sm:inline">
            {t("common:settings.moduleSettings.open")}
          </span>
        </Link>
      )}
    </nav>
  );
}
