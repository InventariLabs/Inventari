import type { FrontendModule, ModuleRoute } from "./moduleInterfaces";

/**
 * The enabled modules as the router mounts them: the ones with a `moduleNav`
 * each get a shell holding its routes, the rest contribute flat routes.
 *
 * A route naming another module's shell (`ModuleRoute.shell`) renders among
 * the host's own routes. With the host switched off it is not mounted: outside
 * its shell the screen loses the nav it was written for.
 *
 * Every route leaves here with the read it asks for: its own, or that of the
 * module declaring it, which for a hosted route is not its host.
 */
export function shellRoutes(enabled: FrontendModule[]): {
  shellModules: FrontendModule[];
  flatRoutes: ModuleRoute[];
} {
  const modules = enabled.map((mod) => ({
    ...mod,
    routes: mod.routes.map((route) => ({
      ...route,
      readPermission: route.readPermission ?? mod.readPermission,
    })),
  }));
  const withNav = modules.filter((mod) => mod.moduleNav);
  const hosted = modules.flatMap((mod) => mod.routes.filter((r) => r.shell));
  return {
    shellModules: withNav.map((mod) => ({
      ...mod,
      routes: [
        ...mod.routes.filter((r) => !r.shell),
        ...hosted.filter((r) => r.shell === mod.name),
      ],
    })),
    flatRoutes: modules
      .filter((mod) => !mod.moduleNav)
      .flatMap((mod) => mod.routes.filter((r) => !r.shell)),
  };
}
