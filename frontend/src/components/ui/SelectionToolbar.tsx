import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

interface SelectionToolbarProps {
  /** How many rows are selected. Zero renders nothing. */
  count: number;
  /**
   * Rows beyond this page that the selection cannot reach; given, the bar says
   * the selection is of this page.
   */
  totalBeyondPage?: number;
  onClear: () => void;
  /** The actions that apply to the selection, in a row after the count. */
  children: ReactNode;
  /** A sentence about the selection's scope, on its own line. */
  note?: ReactNode;
  /** `wide` for three or more actions, so the last is not hidden behind scroll on desktop. */
  width?: "default" | "wide";
  className?: string;
}

/**
 * Floating pill shown while rows are selected, so a temporary state takes no
 * layout band. On a phone it sits above the module navigation or action bar.
 */
export function SelectionToolbar({
  count,
  totalBeyondPage,
  onClear,
  children,
  width = "default",
  note,
  className,
}: SelectionToolbarProps) {
  const { t } = useTranslation("common");

  if (count === 0) return null;

  const scoped =
    totalBeyondPage !== undefined && totalBeyondPage > count
      ? t("selection.countOnPage", { count, total: totalBeyondPage })
      : t("selection.count", { count });

  return (
    <div className="fixed bottom-[calc(var(--mobile-nav-height)+env(safe-area-inset-bottom,0px)+0.5rem)] md:bottom-20 left-0 right-[var(--dock-width,0px)] z-50 pl-[calc(1rem+env(safe-area-inset-left,0px))] pr-[calc(1rem+env(safe-area-inset-right,0px))]">
      <div
        data-keep-clear=""
        role="toolbar"
        aria-label={scoped}
        className={cn(
          "mx-auto rounded-2xl",
          width === "wide" ? "max-w-2xl" : "max-w-lg",
          "border border-border bg-surface-card p-3 shadow-lg",
          className,
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={onClear}
              aria-label={t("actions.clearSelection")}
              title={t("actions.clearSelection")}
            >
              <X size={16} className="text-on-secondary" />
            </Button>
            <span className="text-sm font-semibold text-on tabular-nums">
              {scoped}
            </span>
          </div>

          {/* Actions wrap, not scroll: a scrolled row hid the last action
              with no cue. A single action never breaks across lines. */}
          <div className="flex min-w-0 flex-wrap items-center gap-1 [&>*]:whitespace-nowrap">
            {children}
          </div>
        </div>
        {note && <div className="mt-2 text-xs text-on-secondary">{note}</div>}
      </div>
    </div>
  );
}
