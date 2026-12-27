import { matchPath } from "react-router-dom";
import { moduleRegistry } from "@/lib/moduleRegistry";

/**
 * The screens enabled modules really draw, for the header Back's climb. Excluded:
 * - routes whose modules are all off;
 * - a path only a parameter route accepts while another route spells the segment
 *   out (`/inventory/locations/zone`): a folder, not an id;
 * - a module root its navigation does not list, which only redirects.
 */
export function screensOf(
  enabledModules: string[],
  moduleNav: { basePath: string; items: { path: string }[] } | null,
): (path: string) => boolean {
  const routes = moduleRegistry
    .getRoutes(enabledModules)
    .filter(
      (route) =>
        !route.requiresModules ||
        route.requiresModules.some((name) => enabledModules.includes(name)),
    );
  const root = moduleNav?.basePath.replace(/\/+$/, "");
  const navPaths = moduleNav?.items.map((item) => item.path) ?? [];
  return (path) => {
    if (path === root && !navPaths.includes(path)) return false;
    return routes.some((route) => {
      const match = matchPath({ path: route.path, end: true }, path);
      if (!match) return false;
      const byParameter = Object.keys(match.params).length > 0;
      return (
        !byParameter ||
        !routes.some((other) => other.path.startsWith(`${path}/`))
      );
    });
  };
}
