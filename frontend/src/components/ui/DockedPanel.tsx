import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import {
  hasAlertDialogOpen,
  hasListboxOpen,
  isSheetOnTop,
  hasPopperLayerOpen,
} from "./overlayStack";

/** The panel's width, published for what has to make room for it. */
const DOCK_WIDTH = "25rem";

/** Whether an Escape press belongs to a layer standing over the panel. */
function takenByAnotherLayer(event: KeyboardEvent): boolean {
  return (
    event.defaultPrevented ||
    isSheetOnTop() ||
    hasAlertDialogOpen() ||
    hasPopperLayerOpen() ||
    hasListboxOpen() ||
    document.querySelector('[aria-modal="true"]') !== null
  );
}

interface DockedPanelProps {
  children: React.ReactNode;
  /** Escape asks for it; the panel's own close button is the caller's. */
  onClose: () => void;
  /** Names what the panel shows; a change moves the focus into it again. */
  contentKey: string;
  /** Id of the visible heading that names the panel. */
  "aria-labelledby": string;
}

/**
 * A panel docked at the right edge, beside a list that stays usable: no
 * backdrop and no focus trap (UI_GUIDELINES §4.5). It takes the focus when it
 * opens and hands it back to the control it came from when it closes.
 */
export function DockedPanel({
  children,
  onClose,
  contentKey,
  "aria-labelledby": labelledBy,
}: DockedPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--dock-width", DOCK_WIDTH);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || takenByAnotherLayer(event)) return;
      event.preventDefault();
      onCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      root.style.removeProperty("--dock-width");
      // The focus went with the panel. One the reader has since put elsewhere
      // stays where it is.
      const opener = openerRef.current;
      if (document.activeElement === document.body && opener?.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    const panel = panelRef.current;
    const active = document.activeElement;
    if (!panel || panel.contains(active)) return;
    openerRef.current = active instanceof HTMLElement ? active : null;
    panel.focus({ preventScroll: true });
  }, [contentKey]);

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-labelledby={labelledBy}
      tabIndex={-1}
      // The app bar has no line of its own above a page with a module menu.
      className="[:root:has([data-module-nav])_&]:border-t fixed bottom-0 right-0 top-[var(--app-bar-height)] z-[var(--z-module-nav)] w-[var(--dock-width)] overflow-y-auto border-l border-border bg-surface-card outline-none"
    >
      {children}
    </div>,
    document.body,
  );
}
