import { matchPath } from "react-router-dom";
import type { ModuleNavItem } from "./moduleInterfaces";

const isTab = (item: ModuleNavItem) =>
  item.showOnDesktop !== false || item.showOnMobile !== false;

/**
 * The navigation item whose tab a pathname belongs to.
 *
 * A tab owns its own path and every screen below it, so the deepest matching
 * item wins. An item shown on neither the desktop nor the phone only names its
 * page for the shell, so a tab that claims that page, or a screen below it,
 * lights instead of it. A
 * screen whose address sits outside the section it belongs to —
 * an asset's card at `/equipment/:id`, its edit form, and the add form at
 * `/equipment/add` while the list is `/equipment/assets` — names its tab in
 * `matchPaths`. Anything else under the module belongs to
 * the base tab; a module whose base path is not a tab of its own (the
 * warehouse starts at `/warehouse/todo`) leaves the bar with nothing
 * underlined there.
 */
export function findActiveNavItem(
  pathname: string,
  items: ModuleNavItem[],
  basePath?: string,
): ModuleNavItem | undefined {
  const exact = items.find((item) => pathname === item.path);
  if (exact && isTab(exact)) return exact;

  // A section's own screens win over a pattern another tab declares: a
  // detail page can sit under a tab's prefix while a sibling tab names the
  // section around it.
  const section = items
    .filter(
      (item) => item.path !== basePath && pathname.startsWith(item.path + "/"),
    )
    .sort((a, b) => b.path.length - a.path.length)[0];
  if (section && isTab(section)) return section;

  const declared = items.find((item) =>
    item.matchPaths?.some((pattern) =>
      matchPath({ path: pattern, end: true }, pathname),
    ),
  );
  if (declared) return declared;
  if (exact ?? section) return exact ?? section;

  if (basePath && pathname.startsWith(basePath + "/")) {
    return items.find((item) => item.path === basePath);
  }
  return undefined;
}
