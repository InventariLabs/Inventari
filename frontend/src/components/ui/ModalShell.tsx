/**
 * Shared overlay and backdrop for fullscreen modals with their own focus trap and
 * layout. Backdrop click closes when `onClose` is given. While open it is a layer
 * in the overlay stack, so a sheet under it ignores Escape; what Escape does to
 * the form is the form's business.
 */
import * as React from "react";
import { cn } from "@/lib/utils";
import { registerFormLayer } from "./overlayStack";
import { Z_TIER_TO_VAR, type SheetZTier } from "./Sheet";

type Backdrop = 50 | 60 | 80;

interface ModalShellProps {
  open: boolean;
  onClose?: () => void;
  children: React.ReactNode;
  className?: string;
  /** Wrapper z-index tier (see UI_GUIDELINES §4.1). Default "modal". */
  zIndex?: SheetZTier;
  /** Backdrop opacity. Default 60. */
  backdropOpacity?: Backdrop;
  /**
   * "bottom-sheet" (default): bottom on mobile, centred from sm; "centered":
   * always centred; "fullscreen": fills the viewport.
   */
  layout?: "bottom-sheet" | "centered" | "fullscreen";
}

const backdropClass: Record<Backdrop, string> = {
  50: "bg-black/50",
  60: "bg-black/60",
  80: "bg-black/80",
};

export function ModalShell({
  open,
  onClose,
  children,
  className,
  zIndex = "modal",
  backdropOpacity = 60,
  layout = "bottom-sheet",
}: ModalShellProps) {
  // Only a press that started on the backdrop closes: one ending there after the
  // content shrank still clicks it.
  const pressStartedOnBackdrop = React.useRef(false);

  // A sheet this form was opened over would otherwise take itself for the
  // highest layer and close on an Escape meant for the form.
  React.useEffect(() => {
    if (open) return registerFormLayer();
  }, [open]);

  const handleMouseDown = React.useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      pressStartedOnBackdrop.current = e.target === e.currentTarget;
    },
    [],
  );

  const handleClick = React.useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const startedOnBackdrop = pressStartedOnBackdrop.current;
      pressStartedOnBackdrop.current = false;
      if (startedOnBackdrop && e.target === e.currentTarget) onClose?.();
    },
    [onClose],
  );

  if (!open) return null;
  const layoutClass =
    layout === "bottom-sheet"
      ? "items-end p-0 overflow-hidden pt-[env(safe-area-inset-top,0px)] sm:items-center sm:p-4 sm:pt-[max(1rem,env(safe-area-inset-top,0px))]"
      : layout === "centered"
        ? "items-center p-4 pt-[max(1rem,env(safe-area-inset-top,0px))]"
        : "items-stretch p-0 pt-[env(safe-area-inset-top,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)]";

  return (
    <div
      className={cn(
        // `!m-0`: a page container's `space-y-*` would otherwise give this overlay
        // a top margin and leave the top of the app bar undimmed (see Sheet).
        "fixed inset-0 !m-0 z-[var(--z-modal)] flex justify-center animate-in fade-in duration-200",
        backdropClass[backdropOpacity],
        layoutClass,
        className,
      )}
      style={{ zIndex: Z_TIER_TO_VAR[zIndex] }}
      onMouseDown={onClose ? handleMouseDown : undefined}
      onClick={onClose ? handleClick : undefined}
    >
      <div onClick={(e) => e.stopPropagation()} className="contents">
        {children}
      </div>
    </div>
  );
}

export type { ModalShellProps };
export type { SheetZTier as ModalShellZTier, Backdrop as ModalShellBackdrop };
