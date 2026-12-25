import { matchPath } from "react-router-dom";
import type { ModuleNavItem } from "./moduleInterfaces";

const isTab = (item: ModuleNavItem) =>
  item.showOnDesktop !== false || item.showOnMobile !== false;

/**
 * The navigation item whose tab a pathname belongs to.
 *
 * A tab owns its path and every screen below it; the deepest match wins. An
 * item shown on neither the desktop nor the phone only names its page for the
 * shell, so a tab whose `matchPaths` claims that page, or a screen below it,
 * lights instead of it. `matchPaths` also covers a screen whose address sits
 * outside its section (an asset's card at `/equipment/:id` while the list is
 * `/equipment/assets`). Anything else under the module belongs to the base
 * tab; when the base path is not a tab (the warehouse starts at
 * `/warehouse/todo`), nothing lights.
 */
export function findActiveNavItem(
  pathname: string,
  items: ModuleNavItem[],
  basePath?: string,
): ModuleNavItem | undefined {
  const exact = items.find((item) => pathname === item.path);
  if (exact && isTab(exact)) return exact;

  // A section's own screens win over a pattern another tab declares: a detail
  // page can sit under one tab's prefix and match a sibling's pattern.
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
