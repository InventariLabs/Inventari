import { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { Button } from "@/components/ui/Button";
import {
  hasAlertDialogOpen,
  hasListboxOpen,
  hasPopperLayerOpen,
  registerOverlaySheet,
} from "./overlayStack";

/** Z-index tiers (UI_GUIDELINES §4.1); no numeric literals. */
export type SheetZTier = "modal" | "modal-nested" | "confirm" | "fullscreen";

export const Z_TIER_TO_VAR: Record<SheetZTier, string> = {
  modal: "var(--z-modal)",
  "modal-nested": "var(--z-modal-nested)",
  confirm: "var(--z-confirm)",
  fullscreen: "var(--z-fullscreen)",
};

interface SheetProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
  maxWidth?: "sm" | "md" | "lg" | "xl" | "2xl" | "3xl" | "4xl" | "5xl" | "6xl";
  /** z-index tier (UI_GUIDELINES §4.1), "modal" by default. */
  zIndex?: SheetZTier;
  /** Backdrop opacity: 50 default, 60 over busy backgrounds, 80 for image and scan viewers. */
  backdropOpacity?: 50 | 60 | 80;
  /**
   * aria-label for a dialog with no visible heading, or one too long to announce;
   * otherwise prefer `aria-labelledby`.
   */
  "aria-label"?: string;
  /** Id of the visible heading; preferred, as the announced and shown words cannot drift apart. */
  "aria-labelledby"?: string;
  /** Sets aria-describedby on the panel. */
  "aria-describedby"?: string;
  /** Panel id for a trigger's `aria-controls` (a picker that is a sheet below `sm:`). */
  id?: string;
  /** Whether clicking the backdrop closes the sheet (default true) */
  closeOnBackdropClick?: boolean;
  /**
   * Full-bleed on mobile (no backdrop or rounding), centred modal from `sm`: for
   * operator flows like picking, receiving, scanning. No backdrop-click close on
   * mobile.
   */
  fullBleedOnMobile?: boolean;
  /**
   * Full-bleed at every width: the panel is the viewport (UI_GUIDELINES §4.1
   * fullscreen). Supersedes `fullBleedOnMobile` and ignores `maxWidth`.
   */
  fullBleed?: boolean;
  /**
   * False for content that cannot be recovered (a one-time secret, or an answer
   * still being saved): Escape and backdrop click do not close it. Escape is still swallowed, so it does not
   * reach the layer below.
   */
  dismissible?: boolean;
}

// Spelled out because Tailwind only sees static class names. Capped only from
// `sm:` up: a cap at 390px leaves a sliver of backdrop on each side.
const maxWidthSmClasses: Record<NonNullable<SheetProps["maxWidth"]>, string> = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-md",
  lg: "sm:max-w-lg",
  xl: "sm:max-w-xl",
  "2xl": "sm:max-w-2xl",
  "3xl": "sm:max-w-3xl",
  "4xl": "sm:max-w-4xl",
  "5xl": "sm:max-w-5xl",
  "6xl": "sm:max-w-6xl",
};

// The panel stays off the status bar and the notch, also on a phone held
// sideways, where it is centred with room around it.
const EDGE_INSETS =
  "pt-[env(safe-area-inset-top,0px)] sm:pt-[max(1rem,env(safe-area-inset-top,0px))] sm:pl-[max(1rem,env(safe-area-inset-left,0px))] sm:pr-[max(1rem,env(safe-area-inset-right,0px))]";

const backdropOpacityClasses: Record<
  NonNullable<SheetProps["backdropOpacity"]>,
  string
> = {
  50: "bg-black/50",
  60: "bg-black/60",
  80: "bg-black/80",
};

const backdropOpacitySmClasses: Record<
  NonNullable<SheetProps["backdropOpacity"]>,
  string
> = {
  50: "sm:bg-black/50",
  60: "sm:bg-black/60",
  80: "sm:bg-black/80",
};

/**
 * Bottom sheet on mobile, centred modal on desktop, fullscreen with `fullBleed`
 * (UI_GUIDELINES §4.3). A modal dialog with focus trap, focus restore, scroll
 * lock, and Escape for the topmost sheet.
 */
export function Sheet({
  open,
  onClose,
  children,
  className,
  maxWidth = "md",
  zIndex = "modal",
  backdropOpacity = 50,
  closeOnBackdropClick = true,
  fullBleedOnMobile = false,
  fullBleed = false,
  dismissible = true,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  id,
}: SheetProps) {
  const containerRef = useFocusTrap(open);
  // Read through a ref: a caller's inline handler as a dependency would
  // register the sheet again on each render, above the ones opened over it.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  // A press that started in the panel and ends on the backdrop (content shrank)
  // clicks the backdrop; only a press started there closes.
  const pressStartedOnBackdrop = useRef(false);

  const handleBackdropMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      pressStartedOnBackdrop.current = e.target === e.currentTarget;
    },
    [],
  );

  const handleBackdropClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const startedOnBackdrop = pressStartedOnBackdrop.current;
      pressStartedOnBackdrop.current = false;
      if (startedOnBackdrop && e.target === e.currentTarget) onClose();
    },
    [onClose],
  );

  // ESC + body scroll lock — overlay-specific, deliberately kept here
  // (useFocusTrap handles only Tab cycling + focus save/restore).
  useEffect(() => {
    if (!open) return;

    // Registers as a stacked layer so Escape closes only the top one; the panel
    // is where focus falls back if its source is gone.
    const sheet = registerOverlaySheet(
      containerRef.current,
      dismissible ? () => onCloseRef.current() : undefined,
    );

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Only the topmost sheet acts, so a sheet under another neither closes nor
      // raises its discard question.
      if (!sheet.isTopmost()) return;
      // A list opened inside the sheet (Radix popper) owns this press; closing
      // the sheet too would lose what was typed. The product picker's own list
      // likewise closes first.
      if (hasPopperLayerOpen()) return;
      // The product picker is a list of its own, closed by its input's key
      // handler: the first Escape closes it, the next one the sheet.
      if (hasListboxOpen()) return;
      // So does an alert dialog over the sheet (a discard question), which Radix
      // dismisses in this same phase.
      if (hasAlertDialogOpen()) return;
      // Swallowed either way: an undismissable sheet that let Escape through
      // would close the form behind it instead of itself.
      e.preventDefault();
      if (dismissible) onCloseRef.current();
    };
    // Capture, so `defaultPrevented` is set before Radix reads it: a discard
    // question this press raises mounts mid-event and must not be dismissed by
    // the same keystroke.
    document.addEventListener("keydown", handleEscape, { capture: true });

    return () => {
      sheet.release();
      document.removeEventListener("keydown", handleEscape, {
        capture: true,
      });
      document.body.style.overflow = originalOverflow;
    };
  }, [open, dismissible, containerRef]);

  if (!open) return null;

  // A bleed surface is the screen: there is nothing outside the panel for a
  // press to land on, at either width, so no backdrop-click path is wired.
  const backdropCloses =
    closeOnBackdropClick && dismissible && !fullBleedOnMobile && !fullBleed;

  const overlay = (
    <div
      className={cn(
        // `!m-0`: not portaled, so a spaced parent (`space-y-6`) would give the
        // overlay a top margin and leave a clickable undimmed strip.
        "fixed inset-0 !m-0 justify-center animate-in fade-in duration-200",
        fullBleed
          ? "flex flex-col bg-surface-card pt-[env(safe-area-inset-top,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)]"
          : fullBleedOnMobile
            ? [
                "flex flex-col bg-surface-card sm:items-center sm:justify-center sm:p-4",
                EDGE_INSETS,
                backdropOpacitySmClasses[backdropOpacity],
              ]
            : [
                "flex items-end sm:items-center p-0 sm:p-4",
                EDGE_INSETS,
                backdropOpacityClasses[backdropOpacity],
              ],
      )}
      style={{ zIndex: Z_TIER_TO_VAR[zIndex] }}
      onMouseDown={backdropCloses ? handleBackdropMouseDown : undefined}
      onClick={backdropCloses ? handleBackdropClick : undefined}
    >
      <div
        ref={containerRef}
        id={id}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        className={cn(
          // The panel takes focus when a question's source element is gone; a
          // ring around the whole screen would say nothing.
          "w-full flex flex-col outline-none",
          // The home indicator, below `sm` where the panel ends at the screen's
          // edge. A `SheetFooter` and the camera screen clear it themselves.
          "max-sm:pb-[env(safe-area-inset-bottom,0px)] has-[[data-sheet-footer],[data-scanner-screen]]:pb-0",
          fullBleed
            ? "h-full bg-surface-card overflow-hidden pb-[env(safe-area-inset-bottom,0px)]"
            : fullBleedOnMobile
              ? [
                  "sm:bg-surface-card sm:border sm:border-border sm:rounded-2xl sm:shadow-xl",
                  "h-full sm:h-auto sm:max-h-[90dvh] overflow-hidden",
                  maxWidthSmClasses[maxWidth],
                ]
              : [
                  "bg-surface-card border border-border rounded-t-3xl sm:rounded-2xl shadow-xl",
                  maxWidthSmClasses[maxWidth],
                  "max-h-[90dvh] overflow-hidden animate-in slide-in-from-bottom sm:zoom-in-95 duration-300",
                ],
          className,
        )}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );

  // A panel that is the viewport (at every width, or on a phone) is portaled,
  // else a spaced page container (`space-y-6`) gives it a top margin that lets
  // the app show through.
  return fullBleed || fullBleedOnMobile
    ? createPortal(overlay, document.body)
    : overlay;
}

/** Plain `<h2>`: `Sheet` is not Radix, so there is no title primitive. */
export function SheetTitle({
  className,
  ...props
}: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h2
      className={cn(
        "row-name text-lg font-semibold text-on max-md:text-base",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Scrollable body for content that can outgrow the panel (which is
 * `overflow-hidden`); `min-h-0` lets it shrink. Header and footer stay outside
 * it.
 */
export function SheetBody({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex-1 min-h-0 overflow-y-auto", className)}
      {...props}
    />
  );
}

/**
 * Footer that never scrolls away, with separator, padding and the bottom safe
 * area, which only shows on real hardware. Buttons go in a `SheetActions`;
 * anything else is its sibling.
 */
export function SheetFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-sheet-footer=""
      data-keep-clear=""
      className={cn(
        "shrink-0 border-t border-border bg-surface-card",
        "bar-controls px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Footer buttons: full width on a phone, intrinsic and end-aligned from `sm:`
 * (UI_GUIDELINES §4.3), set here so call sites cannot forget. A child keeping its
 * own width needs `!flex-none`; left-side content takes `mr-auto`.
 */
export function SheetActions({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "bar-controls flex flex-wrap items-center justify-end gap-2",
        // A button whose words do not fit beside the other one takes a row of
        // its own instead of breaking them.
        "[&>button]:flex-1 sm:[&>button]:flex-initial [&>button]:whitespace-nowrap",
        className,
      )}
      {...props}
    />
  );
}

interface SheetHeaderProps {
  /** Heading text. Rendered inside a `SheetTitle`. */
  title?: React.ReactNode;
  /** When provided, renders the trailing close button. */
  onClose?: () => void;
  /** While the sheet is saving, as with `dismissible={false}`. */
  closeDisabled?: boolean;
  /** Defaults to `common:a11y.close`. */
  closeLabel?: string;
  /** Extra content between the title and the close button. */
  children?: React.ReactNode;
  /** Overrides the default padding/border. */
  className?: string;
}

/** Title row for a `Sheet` with a close button; pass `className` for other padding. */
export function SheetHeader({
  title,
  onClose,
  closeDisabled,
  closeLabel,
  children,
  className,
}: SheetHeaderProps) {
  const { t } = useTranslation("common");

  return (
    <div
      className={cn(
        "flex items-center justify-between border-b border-border p-5 max-md:py-4",
        className,
      )}
    >
      {title !== undefined && <SheetTitle>{title}</SheetTitle>}
      {children}
      {onClose && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onClose}
          disabled={closeDisabled}
          aria-label={closeLabel ?? t("a11y.close")}
          className="shrink-0 rounded-full text-on-muted"
        >
          <X size={20} />
        </Button>
      )}
    </div>
  );
}
