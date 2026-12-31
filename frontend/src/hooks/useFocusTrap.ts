import { useEffect, useRef } from "react";

import {
  getSheetFocusReturn,
  getTopmostOverlaySheetPanel,
} from "@/components/ui/overlayStack";

// The parts of a grid or a list the arrows walk (`tabindex="-1"`) are no Tab
// stops, so none of them is where the trap turns round.
const FOCUSABLE_SELECTORS = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]",
]
  .map((selector) => `${selector}:not([tabindex="-1"])`)
  .join(", ");

/**
 * The last focus move: a field that autofocuses before the trap's effect has
 * already taken focus, so this names where it came from.
 */
let lastFocusMove: { from: EventTarget | null; to: EventTarget | null } | null =
  null;
if (typeof document !== "undefined") {
  document.addEventListener(
    "focusout",
    (e) => {
      lastFocusMove = { from: e.target, to: e.relatedTarget };
    },
    true,
  );
}

/** The active traps, oldest first: only the newest one moves focus. */
const activeTraps: HTMLElement[] = [];

/** Layers drawn outside the trapped panel that keep their own keys. */
const OWN_LAYER =
  '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"], [data-radix-popper-content-wrapper]';

/** What Tab can reach: not a `tabindex="-1"` control, nor one that is not drawn. */
function tabbableIn(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTORS),
  ).filter(
    (element) =>
      element.tabIndex >= 0 &&
      (element.checkVisibility?.({ visibilityProperty: true }) ?? true),
  );
}

/** Traps keyboard focus in the container the returned ref is attached to. */
export function useFocusTrap<T extends HTMLElement = HTMLDivElement>(
  isActive: boolean,
) {
  const containerRef = useRef<T>(null);
  const previousFocusRef = useRef<Element | null>(null);

  useEffect(() => {
    if (!isActive) return;

    const container = containerRef.current;
    if (!container) return;

    // The element to restore focus to; if a field inside already took focus, the
    // one it took it from.
    const active = document.activeElement;
    previousFocusRef.current =
      active && container.contains(active)
        ? lastFocusMove?.to === active &&
          lastFocusMove.from instanceof Element &&
          !container.contains(lastFocusMove.from)
          ? lastFocusMove.from
          : null
        : active;

    // A control that focused itself keeps focus; the first focusable (usually
    // Close) is only the default.
    if (!container.contains(document.activeElement)) {
      container.querySelector<HTMLElement>(FOCUSABLE_SELECTORS)?.focus();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key !== "Tab" ||
        activeTraps[activeTraps.length - 1] !== container
      ) {
        return;
      }

      const focusable = tabbableIn(container);
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const current = document.activeElement;
      const inside = container.contains(current);
      if (!inside && current?.closest(OWN_LAYER)) return;

      // Focus on the panel or outside it (its element gone) goes back in.
      const stray = !inside || current === container;
      if (
        e.shiftKey ? stray || current === first : !inside || current === last
      ) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };

    activeTraps.push(container);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      activeTraps.splice(activeTraps.lastIndexOf(container), 1);
      const previous = previousFocusRef.current;
      if (
        previous instanceof HTMLElement &&
        previous !== document.body &&
        previous.isConnected
      ) {
        previous.focus();
        return;
      }
      const opener = getSheetFocusReturn(container);
      if (opener) {
        opener.focus();
        return;
      }
      // The opener is gone or was never a control; rather than let focus fall to
      // <body> behind an open sheet, give it to that sheet.
      const panel = getTopmostOverlaySheetPanel();
      if (panel && panel !== container) panel.focus();
    };
  }, [isActive]);

  return containerRef;
}
