import type { FrontendModule } from "./moduleInterfaces";

/**
 * Where a module opens, for both the Launcher tile and the header
 * ModuleSwitcher.
 * Priority: launcher.linkTo > moduleNav.basePath > routes[0].path > "/".
 */
export function resolveModuleTarget(module: FrontendModule): string {
  return (
    module.launcher?.linkTo ??
    module.moduleNav?.basePath ??
    module.routes[0]?.path ??
    "/"
  );
}
