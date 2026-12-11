import type { HTMLAttributes } from "react";
import type { LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { FrontendModule } from "@/lib/moduleRegistry";
import { resolveModuleTarget } from "@/lib/moduleRegistry";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";

/** Letters a word may have before the phone label steps down a size: 12px fits about this many in a tile. */
const LONG_LABEL_WORD = 12;

/**
 * The module's glyph on a quiet chip. The module's colour is a wash behind a
 * neutral glyph, not a saturated square with a white one: the hue still tells
 * the tiles apart, and nothing on the screen shouts louder than the status.
 * No `dark:` override is needed — the wash is translucent and the glyph and
 * the hairline are theme tokens.
 */
function TileGlyph({
  Icon,
  color,
  className,
  size,
}: {
  Icon: LucideIcon;
  color?: string;
  className: string;
  size: number;
}) {
  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden",
        "bg-surface-card ring-1 ring-inset ring-border",
        className,
      )}
    >
      {color && (
        <span
          aria-hidden="true"
          className={cn("absolute inset-0 opacity-[0.14]", color)}
        />
      )}
      <Icon
        size={size}
        strokeWidth={1.75}
        className="relative text-on-secondary"
      />
    </span>
  );
}

interface StatusBadge {
  count: number;
  /** Full-form key, translated here with `{ count }` (FrontendModule.useStatusBadge). */
  labelKey: string;
  failed?: boolean;
}

interface ModuleTileProps extends HTMLAttributes<HTMLAnchorElement> {
  module: FrontendModule;
  statusBadge?: StatusBadge | null;
  /**
   * The tile can be dragged to reorder it. The caller spreads `useSortable`'s
   * attributes and listeners on this component, and they land on the link —
   * the tile's one interactive element and the node the reader lands on. On
   * the `<li>` around it they made a `role="button"` holding a link, two tab
   * stops per tile, in a list that may hold only list items. All the flag
   * itself adds is the cursor: the whole card is the handle.
   */
  sortable?: boolean;
}

/**
 * ModuleTile — single module entry in the Launcher.
 *
 * Responsive dual layout:
 *   • Mobile (< md): compact vertical tile (app-drawer style).
 *   • Desktop (≥ md): square card — icon on top, name, description, status badge at bottom.
 */
export function ModuleTile({
  module,
  statusBadge,
  sortable,
  ...handle
}: ModuleTileProps) {
  const { t } = useTranslation("common");
  const tDyn = makeTDynamic(t);

  const cfg = module.launcher!;
  const dest = resolveModuleTarget(module);
  const Icon = cfg.icon;
  const displayName = tDyn(cfg.displayName);
  const description = cfg.description ? tDyn(cfg.description) : undefined;
  const badgeFailed = statusBadge?.failed === true;
  const hasStatusBadge = statusBadge && statusBadge.count > 0;
  // The module hands over a key; the words are the reader's language's.
  const countLabel = hasStatusBadge
    ? tDyn(statusBadge.labelKey, { count: statusBadge.count })
    : "";
  const failedNote = t("launcher.badgeUnavailable");
  // The hover title. The link takes its name from its content — the name,
  // the description, the count or the failed note it shows — because an
  // `aria-label` of the name alone left the rest out of what a voice user
  // can call it by (WCAG 2.5.3).
  const badgeLabel = badgeFailed
    ? `${displayName}, ${failedNote}`
    : hasStatusBadge
      ? `${displayName}, ${statusBadge.count} ${countLabel}`
      : displayName;
  const hasLongWord = displayName
    .split(/\s+/)
    .some((word) => word.length > LONG_LABEL_WORD);

  // Shared focus / grab styles
  const baseLinkClasses = cn(
    "relative block h-full rounded-2xl md:rounded-xl",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2",
    sortable && "cursor-grab active:cursor-grabbing",
  );

  return (
    <Link
      to={dest}
      className={baseLinkClasses}
      title={hasStatusBadge ? badgeLabel : undefined}
      {...handle}
    >
      {/* ── Mobile layout (< md) ── */}
      <div
        className={cn(
          "md:hidden flex flex-col items-center gap-1.5 px-1 pt-3 pb-2.5 rounded-2xl",
          "hover:bg-surface-raised active:scale-95 transition-all duration-150",
        )}
      >
        <div className="relative shrink-0">
          <TileGlyph
            Icon={Icon}
            color={cfg.color}
            size={26}
            className="w-14 h-14 rounded-[18px]"
          />
          {hasStatusBadge && (
            <span
              className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-amber-950 text-[10px] font-medium flex items-center justify-center leading-none"
              aria-hidden="true"
            >
              {statusBadge.count > 99 ? "99+" : statusBadge.count}
            </span>
          )}
        </div>
        <span
          className={cn(
            "font-medium text-center leading-tight line-clamp-2 w-full hyphens-auto break-words",
            // A word wider than the label box has no hyphenation dictionary
            // on every browser, and the break-words fallback then leaves
            // "Zatwierdzeni" over a lone "a": a long word steps down to the
            // micro size so it stays whole.
            hasLongWord ? "text-[10px]" : "text-xs",
            "text-on",
          )}
        >
          {displayName}
        </span>
        {badgeFailed && (
          <span className="text-[10px] text-on-muted leading-tight text-center">
            {failedNote}
          </span>
        )}
        {hasStatusBadge && (
          <span className="text-[10px] font-medium text-on-warning leading-tight text-center">
            {statusBadge.count > 99 ? "99+" : statusBadge.count} {countLabel}
          </span>
        )}
      </div>

      {/* ── Desktop layout (≥ md) ── */}
      <div
        className={cn(
          "hidden md:flex h-full flex-col gap-4 p-5 rounded-xl text-left",
          "bg-surface-card border border-border",
          "hover:border-primary-300 hover:shadow-md",
          "active:scale-[0.99] transition-[box-shadow,border-color,transform] duration-200",
        )}
      >
        <TileGlyph
          Icon={Icon}
          color={cfg.color}
          size={22}
          className="w-11 h-11 rounded-[10px]"
        />
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-semibold text-on leading-snug line-clamp-2">
            {displayName}
          </span>
          {description && (
            <span className="text-xs text-on-muted leading-normal line-clamp-2">
              {description}
            </span>
          )}
        </div>

        {/* Footer: the status, pinned to the tile's bottom edge */}
        {badgeFailed && (
          <span className="mt-auto text-xs text-on-muted">{failedNote}</span>
        )}
        {hasStatusBadge && (
          <span className="mt-auto inline-flex items-center gap-2 text-xs font-medium text-on-warning">
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
            />
            {statusBadge.count > 99 ? "99+" : statusBadge.count} {countLabel}
          </span>
        )}
      </div>
    </Link>
  );
}
