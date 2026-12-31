import { useEffect, useRef, useState } from "react";

import {
  hasModalLayerOpen,
  hasOverlayOpen,
} from "@/components/ui/overlayStack";

/** How long the title has to hold still before it is read out. */
const SETTLE_MS = 300;

function focusPage(): void {
  const page = document.getElementById("main-content");
  // A field the new page focused itself, or a window over it, keeps focus.
  if (!page || page.contains(document.activeElement) || hasModalLayerOpen()) {
    return;
  }
  // Only while it holds focus: a lasting tabindex would let a press on any bare
  // spot of the page focus it.
  page.tabIndex = -1;
  page.addEventListener("blur", () => page.removeAttribute("tabindex"), {
    once: true,
  });
  page.focus({ preventScroll: true });
}

/**
 * A route change loads no document, so nothing moves focus or names the new
 * page by itself. Focuses the page and returns its title, for a live region.
 */
export function useRouteAnnouncement(pathname: string): string {
  const [message, setMessage] = useState("");
  // The path the shell opened on, until the first move away from it.
  const opened = useRef<string | null>(pathname);

  useEffect(() => {
    if (opened.current === pathname) return;
    opened.current = null;
    focusPage();
    // Emptied, so two pages of one name are both read out.
    setMessage("");
    let timer: number | undefined;
    // The page being left can stay up, holding focus, until the new one has
    // loaded. Focus is picked up again only if it goes down with that page.
    let held = document.activeElement;
    const settle = () => {
      if (
        held &&
        !held.isConnected &&
        document.activeElement === document.body &&
        !hasOverlayOpen()
      ) {
        held = null;
        focusPage();
      }
      setMessage(document.title);
    };
    const readLater = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(settle, SETTLE_MS);
    };
    // A record's page is titled only once its record has arrived.
    const observer = new MutationObserver(readLater);
    observer.observe(document.head, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    readLater();
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [pathname]);

  return message;
}
