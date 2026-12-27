import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronDown, LayoutGrid } from "lucide-react";
import {
  moduleRegistry,
  resolveModuleTarget,
  type FrontendModule,
} from "@/lib/moduleRegistry";
import { useHasPermission } from "@/hooks/useHasPermission";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";

interface ModuleSwitcherProps {
  activeModule: FrontendModule;
  enabledModules: string[];
  /** Modules focus mode hides from navigation listings. */
  hiddenModules?: string[];
}

/**
 * Header dropdown of visible modules, the only persistent cross-module navigation
 * on desktop besides the command palette. Interaction mirrors `UserMenu`.
 */
export function ModuleSwitcher({
  activeModule,
  enabledModules,
  hiddenModules = [],
}: ModuleSwitcherProps) {
  const { t } = useTranslation("common");
  const tDyn = makeTDynamic(t);
  const isAdmin = useHasPermission("admin:access");
  const [open, setOpen] = useState(false);
  // The header's capture handler asks a dirty form for these links too.

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!(e.target as Element).closest("[data-module-switcher]")) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const modules = moduleRegistry
    .getVisibleModules(enabledModules, hiddenModules)
    .sort((a, b) =>
      tDyn(a.launcher!.displayName).localeCompare(
        tDyn(b.launcher!.displayName),
      ),
    );

  // With one visible module (focus mode) there is nothing to switch.
  if (modules.length <= 1) return null;

  const ActiveIcon = activeModule.launcher!.icon;

  return (
    <div className="relative min-w-0 max-w-full" data-module-switcher>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex min-w-0 max-w-full items-center gap-0.5 sm:gap-1 md:gap-1.5 rounded-lg px-1 sm:px-1.5 py-1.5 min-h-touch md:py-1 md:min-h-0 md:mx-1 text-sm font-semibold text-on hover:bg-surface-raised transition-colors"
      >
        {/* The icon yields its room to the name on a phone; above `sm`
            there is space for both. */}
        <ActiveIcon
          size={16}
          className="hidden shrink-0 text-on-muted sm:block"
        />
        {/* Takes the room the actions leave; a long name wraps to two lines,
            and a long word breaks, as the whole name tells modules apart. */}
        <span className="min-w-0 line-clamp-2 break-words text-left leading-tight">
          {tDyn(activeModule.launcher!.displayName)}
        </span>
        {/* The visible module name starts the accessible name (for voice
            users); the purpose follows, read but not shown, and the space keeps
            them two words. */}{" "}
        <span className="sr-only">{t("navigation.switchModule")}</span>
        <ChevronDown size={14} className="shrink-0 text-on-muted" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full mt-1 w-max min-w-56 max-w-[calc(100vw-2rem)] max-h-[70vh] overflow-y-auto rounded-xl border border-border bg-surface-card shadow-2xl py-1 z-[var(--z-module-nav)]"
        >
          {modules.map((mod) => {
            const Icon = mod.launcher!.icon;
            const isActive = mod.name === activeModule.name;
            return (
              <Link
                key={mod.name}
                to={resolveModuleTarget(mod)}
                role="menuitem"
                onClick={() => setOpen(false)}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2.5 px-4 py-2 max-md:min-h-control-lg md:touch:min-h-touch text-sm transition-colors",
                  isActive
                    ? "bg-primary-50 text-on font-semibold"
                    : "text-on-secondary hover:bg-surface-raised",
                )}
              >
                <Icon size={15} className="shrink-0" />
                <span>{tDyn(mod.launcher!.displayName)}</span>
              </Link>
            );
          })}
          <div className="mt-1 border-t border-border pt-1">
            {/* Administrators get the settings screen; members the module
                grid. */}
            <Link
              to={isAdmin ? "/settings/my-modules" : "/launcher"}
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 px-4 py-2 max-md:min-h-control-lg md:touch:min-h-touch text-sm text-on-secondary hover:bg-surface-raised transition-colors"
            >
              <LayoutGrid size={15} className="shrink-0" />
              {isAdmin
                ? t("settings.tabs.myModules")
                : t("navigation.allModules", "All modules")}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
