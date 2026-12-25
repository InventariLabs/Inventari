import { logger } from "@/utils/logger";
import { moduleRegistry } from "./registry";

/**
 * The import that runs one module's registration: a `module.ts` registers
 * itself as a side effect of import.
 *
 * Not `eager: true`, which would put every module's registration code, and the
 * API layer it drags in, into the entry chunk for every reader. This way each
 * is a chunk of its own, fetched only for an organization that uses it.
 */
const loaders = import.meta.glob<unknown>("../../modules/*/module.ts");

function loaderFor(moduleName: string): (() => Promise<unknown>) | undefined {
  return loaders[`../../modules/${moduleName}/module.ts`];
}

/**
 * Registers the named modules.
 *
 * Names without a frontend module (`core`, `items`: core surfaces the enabled
 * list carries along) are skipped. A module whose chunk fails to load is logged
 * and skipped, so one broken module does not take the shell down. The names
 * that failed are returned for the caller to report: the router answers every
 * address of such a module with Page Not Found.
 */
export async function registerModules(
  enabledModules: string[],
): Promise<string[]> {
  const wanted = enabledModules
    .map((name) => ({ name, load: loaderFor(name) }))
    .filter((entry): entry is { name: string; load: () => Promise<unknown> } =>
      Boolean(entry.load),
    );

  const results = await Promise.allSettled(wanted.map(({ load }) => load()));
  const failed: string[] = [];
  results.forEach((result, i) => {
    if (result.status === "rejected") {
      failed.push(wanted[i].name);
      logger.error(
        `[ModuleRegistry] Failed to load module "${wanted[i].name}":`,
        result.reason,
      );
    }
  });
  const loaded = wanted.map(({ name }) => name);
  moduleRegistry.warnOrphanedNav(loaded);
  moduleRegistry.warnUnmatchedNavOverrides(loaded);
  return failed;
}
