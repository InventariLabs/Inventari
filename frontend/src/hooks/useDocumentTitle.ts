import { useEffect, useRef } from "react";

/** What the tab says when the page has no title of its own. */
const APP_TITLE = "Inventari";

/** The titles of the mounted holders, oldest first; the newest one names the tab. */
const holders: { title: string | null }[] = [];

function paint(): void {
  const named = holders.filter((holder) => holder.title);
  const top = named[named.length - 1];
  document.title = top ? `${top.title} · ${APP_TITLE}` : APP_TITLE;
}

/**
 * Titles the tab and history entry `<page> · Inventari`, which screen readers
 * announce on navigation. Pass the page heading in the current language. With
 * several holders mounted, the last mounted one with a title wins, and on unmount
 * the next takes over; the plain name returns when none is left.
 */
export function useDocumentTitle(title: string | null | undefined): void {
  // One entry per mount, keeping its place when re-titled, so a language switch
  // does not reorder holders.
  const holder = useRef<{ title: string | null }>({ title: null });
  useEffect(() => {
    const mine = holder.current;
    holders.push(mine);
    return () => {
      holders.splice(holders.indexOf(mine), 1);
      paint();
    };
  }, []);
  useEffect(() => {
    holder.current.title = title || null;
    paint();
  }, [title]);
}
