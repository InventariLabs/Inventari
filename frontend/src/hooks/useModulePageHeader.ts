import { createContext, useContext, useEffect, type ReactNode } from "react";

interface PageHeaderData {
  title?: string;
  /** The page draws its own heading: the shell names none, not even the
   *  section's. */
  untitled?: boolean;
  subtitle?: string;
  /** A phone leaves the subtitle out. Set this where it carries a fact the
   *  page says nowhere else. */
  subtitleOnPhone?: boolean;
  /**
   * The page's only action on a phone is the three dots. A shell whose phone
   * bar is the page's title (Settings) then draws them in the bar, not on a
   * line of their own.
   */
  actionsInPhoneBar?: boolean;
  actions?: ReactNode;
  /**
   * The level directly above, by the address its screen lives at (not one that
   * redirects). From `sm` up the shell links to it over the title, under the
   * name the menus give it.
   */
  backTo?: string;
  /** The name of the screen at `backTo` when no menu has it: a record's own. */
  backLabel?: string;
  /**
   * The level above under a name of the page's own, shown on a phone too, where
   * the "back" arrow does not say to what. `onSelect` goes there
   * (`useBackToScreen`), so a screen can pop instead of adding an entry.
   */
  parent?: { label: string; to: string; onSelect: () => void };
  /** Optional badge rendered next to the title (e.g. status). */
  statusBadge?: ReactNode;
  /**
   * Where the record stands in its process, between the title and the actions from
   * `md` up. A phone's page draws it itself, under the header.
   */
  steps?: ReactNode;
}

export type { PageHeaderData };

/**
 * Not a silent `() => {}`: only `SettingsShell` and `ModuleShell` provide the
 * context, and a page on a flat `AppShell` route would lose its title and actions
 * unnoticed.
 */
function warnAboutMissingProvider(data: PageHeaderData): void {
  // The hook's own unmount cleanup passes `{}`; that one is not a complaint.
  if (!import.meta.env.DEV || Object.keys(data).length === 0) return;
  // `console.error`, not `warn`: this is a wiring mistake, and the repo
  // allows no other console method.
  console.error(
    "useModulePageHeader: setHeader called outside a PageHeaderContext " +
      `provider — the header (${data.title ?? "untitled"}) and its actions ` +
      "are dropped. Render this page under SettingsShell or ModuleShell.",
  );
}

export const PageHeaderContext = createContext<{
  data: PageHeaderData;
  setHeader: (data: PageHeaderData) => void;
}>({ data: {}, setHeader: warnAboutMissingProvider });

/**
 * Shell page header for module pages; the header is reset on unmount, so callers
 * need no cleanup.
 */
export function useModulePageHeader() {
  const ctx = useContext(PageHeaderContext);
  const { setHeader } = ctx;

  useEffect(() => {
    return () => {
      setHeader({});
    };
  }, [setHeader]);

  return ctx;
}
