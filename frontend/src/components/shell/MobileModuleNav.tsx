import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MoreHorizontal, type LucideIcon } from "lucide-react";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useNavLeaveGuard } from "@/hooks/useNavLeaveGuard";
import type { ModuleNavItem } from "@/lib/moduleRegistry";
import { cn } from "@/lib/utils";

interface ModuleLink {
  basePath: string;
  displayName: string;
  icon: LucideIcon;
}

interface MobileModuleNavProps {
  bar: ModuleNavItem[];
  more: ModuleNavItem[];
  hasBar: boolean;
  isActive: (path: string) => boolean;
  otherModules?: ModuleLink[];
}

/** Mobile bottom navigation bar for the active module (rendered by AppShell). */
export function MobileModuleNav({
  bar,
  more,
  hasBar,
  isActive,
  otherModules = [],
}: MobileModuleNavProps) {
  const { t } = useTranslation("common");
  const tDyn = makeTDynamic(t);
  const [moreOpen, setMoreOpen] = useState(false);
  // The phone's module menu asks a dirty form like the desktop tabs; capture
  // stops a blocked click before the router or the more-menu sees it.
  const { guardClick, confirmDialogProps } = useNavLeaveGuard();

  return (
    // A `<nav>`: below `md` the desktop one is hidden, leaving no navigation
    // landmark.
    <nav
      data-keep-clear=""
      aria-label={t("navigation.moduleNavigation")}
      // The background extends under the home indicator via safe-area padding;
      // the content row's height is shared with AppShell.
      onClickCapture={guardClick}
      className="md:hidden fixed bottom-0 left-0 right-0 bg-surface-card border-t border-border pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] z-[var(--z-module-nav)]"
    >
      {moreOpen && (
        <div className="border-t border-border bg-surface-card max-h-[60vh] overflow-y-auto">
          {hasBar && more.length > 0 && (
            <div className="grid grid-cols-3 gap-1 p-3">
              {more.map((item: ModuleNavItem) => {
                const active = isActive(item.path);
                const Icon = item.icon;
                const Badge = item.Badge;
                const labelKey = item.mobileLabelKey ?? item.labelKey;
                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    onClick={() => setMoreOpen(false)}
                    className={cn(
                      "flex flex-col items-center py-2.5 rounded-xl transition-colors",
                      active
                        ? // The tint marks "active"; `text-primary-600` fails contrast at this size
                          // and profiles repaint the ramp (UI_GUIDELINES §1.1).
                          "bg-primary-50 font-semibold text-on"
                        : "text-on-secondary hover:text-on hover:bg-surface-raised/50",
                    )}
                    aria-current={active ? "page" : undefined}
                  >
                    <Icon size={20} />
                    <span className="text-xs mt-1 flex items-center gap-1 max-w-full">
                      {/* The side padding of a clipped label holds the edge of a
                          last "y" or "w", which reaches past its word. */}
                      <span className="line-clamp-2 min-w-0 px-0.5 text-center">
                        {tDyn(labelKey)}
                      </span>
                      {Badge && (
                        <span className="shrink-0">
                          <Badge />
                        </span>
                      )}
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
          {otherModules.length > 0 && (
            <div className="border-t border-border px-3 py-2">
              <p className="text-[10px] font-medium uppercase tracking-widest text-on-muted px-1 mb-1">
                {t("navigation.modules", { defaultValue: "Modules" })}
              </p>
              <div className="grid grid-cols-3 gap-1">
                {otherModules.map((mod) => {
                  const Icon = mod.icon;
                  return (
                    <Link
                      key={mod.basePath}
                      to={mod.basePath}
                      onClick={() => setMoreOpen(false)}
                      className="flex flex-col items-center py-2.5 rounded-xl text-on-secondary hover:text-on hover:bg-surface-raised/50 transition-colors"
                    >
                      <Icon size={20} />
                      <span className="text-xs mt-1 line-clamp-2 max-w-full px-0.5 text-center">
                        {mod.displayName}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
      <div className="flex h-[var(--mobile-nav-height)] items-center justify-around">
        {bar.map((item: ModuleNavItem) => {
          const active = isActive(item.path);
          const Icon = item.icon;
          const Badge = item.Badge;
          const labelKey = item.mobileLabelKey ?? item.labelKey;
          return (
            <Link
              key={item.path}
              to={item.path}
              onClick={() => setMoreOpen(false)}
              className={cn(
                "flex flex-col w-full min-w-0 items-center justify-center py-2 rounded-xl -outline-offset-2 transition-colors",
                active
                  ? // Weight and colour mark "active"; neutral label, as above.
                    "font-semibold text-on"
                  : "text-on-muted hover:text-on-secondary",
              )}
              aria-label={tDyn(labelKey)}
              aria-current={active ? "page" : undefined}
            >
              {/* At the icon's corner, a count takes no width from the label. */}
              <span className="relative">
                <Icon size={20} />
                {Badge && (
                  <span className="absolute -top-1.5 left-3 flex">
                    <Badge />
                  </span>
                )}
              </span>
              <span className="text-xs mt-0.5 truncate max-w-full px-0.5">
                {tDyn(labelKey)}
              </span>
            </Link>
          );
        })}
        {hasBar && more.length > 0 && (
          <Button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            variant="ghost"
            size="contentSm"
            className={cn(
              "min-w-0 flex-col w-full px-0 py-2 rounded-xl gap-0.5 hover:bg-transparent active:bg-transparent",
              // Same neutral-token rule as the bar's tabs above.
              moreOpen
                ? "font-semibold text-on"
                : "text-on-muted hover:text-on-secondary",
            )}
            aria-label={t("navigation.more", { defaultValue: "More" })}
            aria-expanded={moreOpen}
          >
            <MoreHorizontal size={20} />
            <span className="text-xs mt-0.5">
              {t("navigation.more", { defaultValue: "More" })}
            </span>
          </Button>
        )}
      </div>

      <ConfirmDialog {...confirmDialogProps} />
    </nav>
  );
}
