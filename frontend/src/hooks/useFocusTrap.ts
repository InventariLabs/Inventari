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
      if (e.key !== "Tab") return;

      const focusable = Array.from(
        container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTORS),
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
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
