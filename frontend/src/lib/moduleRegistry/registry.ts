import { onCatalogLoaded } from "@/i18n/config";
import { logger } from "@/utils/logger";
import { CORE_SECTION_NAV } from "./coreSections";
import {
  acceptedI18nOverrides,
  applyI18nOverrides,
  applyThemeOverrides,
  noteCatalogLanded,
} from "./registryI18nTheme";
import { RegistryQueries } from "./registryQueries";
import type {
  ColumnContributor,
  CoreFormName,
  FrontendModule,
  ListFilterContributor,
  ModuleNavItem,
} from "./moduleInterfaces";

/**
 * The nav items a module shows, their paths as written.
 *
 * Not resolved against `basePath`: the shell links each item as written, so a
 * relative path links nowhere and the check here has to see it.
 */
function shownNavItems(
  mod: FrontendModule,
  isRegistered: (name: string) => boolean,
): ModuleNavItem[] {
  // An item whose `requiresModules` are all off is not shown, so no route has
  // to answer it.
  return mod.moduleNav!.items.filter(
    (item) =>
      !item.requiresModules?.length || item.requiresModules.some(isRegistered),
  );
}

function matchPathPattern(navPath: string, routePath: string): boolean {
  const navSegments = navPath.split("/").filter(Boolean);
  const routeSegments = routePath.split("/").filter(Boolean);
  if (navSegments.length !== routeSegments.length) return false;
  return routeSegments.every(
    (seg, i) => seg.startsWith(":") || seg === navSegments[i],
  );
}

class ModuleRegistry {
  private modules = new Map<string, FrontendModule>();
  private columnContributors = new Map<string, ColumnContributor[]>();
  private listFilterContributors = new Map<string, ListFilterContributor[]>();
  private appliedI18nModules = new Set<string>();
  // Pristine namespace bundles, keyed `${lang}:${ns}`, from before the first
  // override touched that pair; removals restore from here.
  private savedI18nBundles = new Map<string, Record<string, unknown>>();
  private appliedThemeModules = new Set<string>();
  private savedThemeVars = new Map<string, Record<string, string>>();
  readonly queries = new RegistryQueries(
    this.modules,
    this.columnContributors,
    this.listFilterContributors,
  );
  private listeners = new Set<() => void>();

  /**
   * Calls `listener` after each registration and returns the way to stop.
   * Modules register after the shell mounts, so whoever reads a declaration
   * above the routes has to hear of it.
   */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  register(module: FrontendModule) {
    this.modules.set(module.name, module);
    if (module.columnContributors) {
      module.columnContributors.forEach((c) => {
        this.addColumnContributor("items", c);
      });
    }
    if (module.listFilterContributors) {
      module.listFilterContributors.forEach((c) => {
        this.addListFilterContributor("items", c);
      });
    }
    this.listeners.forEach((listener) => listener());
  }

  /**
   * Warns about nav items of the named modules that no route answers.
   * `moduleNames` are the modules that are enabled and loaded.
   *
   * Run once all modules are registered: a route another module hosts in this
   * one's shell (`ModuleRoute.shell`) counts, and that module may register later.
   */
  warnOrphanedNav(moduleNames: string[]) {
    const hosted = [...this.modules.values()].flatMap((m) => m.routes ?? []);
    // The registry keeps a module it has loaded after the organization
    // switches it off, so "registered" is not "enabled".
    const enabled = new Set(moduleNames);
    moduleNames.forEach((name) => {
      const module = this.modules.get(name);
      if (!module?.moduleNav || !module.routes) return;
      const routes = [
        ...module.routes,
        ...hosted.filter((r) => r.shell === module.name),
      ];
      const items = shownNavItems(module, (n) => enabled.has(n));
      const relative = items
        .map((item) => item.path)
        .filter((p) => !p.startsWith("/"));
      if (relative.length > 0) {
        logger.warn(
          `[ModuleRegistry] Module "${module.name}" has moduleNav items whose ` +
            `path is not absolute (the shell links them as written): ` +
            relative.map((p) => JSON.stringify(p)).join(", "),
        );
      }
      const orphanedNav = items
        .filter(({ path }) => path.startsWith("/"))
        .filter(({ path, requiresModules = [] }) => {
          // A link into a module the item needs is answered by that module,
          // in whichever shell its route renders.
          const needed = requiresModules
            .filter((n) => enabled.has(n))
            .flatMap((n) => this.modules.get(n)?.routes ?? []);
          return ![...routes, ...needed].some(
            (r) =>
              r.path === path ||
              (r.path.includes(":") && matchPathPattern(path, r.path)),
          );
        })
        .map((item) => item.path);
      if (orphanedNav.length > 0) {
        logger.warn(
          `[ModuleRegistry] Module "${module.name}" has moduleNav items ` +
            `without matching routes: ${orphanedNav.join(", ")}`,
        );
      }
    });
  }

  /**
   * Development aid: names the `navOverrides` of the named modules whose
   * `targetPath` is no navigation item of the modules registered here. Such an
   * override is otherwise accepted in silence and changes nothing.
   *
   * Run once the modules are registered, like `warnOrphanedNav`. A target in a
   * module this organization has not enabled is named too.
   */
  warnUnmatchedNavOverrides(moduleNames: string[]) {
    if (!import.meta.env.DEV) return;
    const navPaths = new Set([
      ...Object.values(CORE_SECTION_NAV).map((item) => item.path),
      ...[...this.modules.values()].flatMap(
        (m) => m.moduleNav?.items.map((item) => item.path) ?? [],
      ),
    ]);
    moduleNames.forEach((name) => {
      const unmatched = (this.modules.get(name)?.navOverrides ?? [])
        .map((override) => override.targetPath)
        .filter((path) => !navPaths.has(path));
      if (unmatched.length > 0) {
        logger.warn(
          `[ModuleRegistry] Module "${name}" has navOverrides that match no ` +
            `navigation item of the modules loaded here: ${unmatched.join(", ")}`,
        );
      }
    });
  }

  getRoutes(enabledModules: string[]) {
    return this.queries.getRoutes(enabledModules);
  }

  getModule(name: string) {
    return this.queries.getModule(name);
  }

  getSlotComponents(slotName: string, enabledModules: string[]) {
    return this.queries.getSlotComponents(slotName, enabledModules);
  }

  getSlotContributions(slotName: string, enabledModules: string[]) {
    return this.queries.getSlotContributions(slotName, enabledModules);
  }

  getBulkActions(enabledModules: string[]) {
    return this.queries.getBulkActions(enabledModules);
  }

  /**
   * Rules modules contribute to one core form, in priority order. Run them
   * through `useModuleValidation`, which owns the contract (core errors win, a
   * throwing rule is skipped); see `ValidationRule` in `moduleInterfaces.ts`.
   */
  getValidationRules(form: CoreFormName, enabledModules: string[]) {
    return this.queries.getValidationRules(form, enabledModules);
  }

  getAllRegisteredModules() {
    return this.queries.getAllRegisteredModules();
  }

  getNavOverrides(enabledModules: string[]) {
    return this.queries.getNavOverrides(enabledModules);
  }

  getLabelPurposes(enabledModules: string[]) {
    return this.queries.getLabelPurposes(enabledModules);
  }

  getListFilterContributors(table: string, enabledModules: string[]) {
    return this.queries.getListFilterContributors(table, enabledModules);
  }

  getColumnContributors(table: string, enabledModules: string[]) {
    return this.queries.getColumnContributors(table, enabledModules);
  }

  getActionItemProviders(enabledModules: string[]) {
    return this.queries.getActionItemProviders(enabledModules);
  }

  /** The translation overrides of `module` that take effect (see {@link acceptedI18nOverrides}). */
  effectiveI18nOverrides(module: FrontendModule) {
    return acceptedI18nOverrides(module);
  }

  applyI18nOverrides(enabledModules: string[]) {
    applyI18nOverrides(
      enabledModules,
      this.modules,
      this.appliedI18nModules,
      this.savedI18nBundles,
    );
  }

  /**
   * A translation catalog arrived through the dynamic i18n backend
   * (`onCatalogLoaded`). It must not bury the overrides applied before it, and
   * it becomes the pristine state a removal restores. See `noteCatalogLanded`.
   */
  catalogLoaded(
    language: string,
    namespace: string,
    catalog: Record<string, unknown>,
  ) {
    noteCatalogLanded(
      language,
      namespace,
      catalog,
      this.modules,
      this.appliedI18nModules,
      this.savedI18nBundles,
    );
  }

  private addListFilterContributor(
    table: string,
    contributor: ListFilterContributor,
  ) {
    const existing = this.listFilterContributors.get(table) ?? [];
    const idx = existing.findIndex((c) => c.key === contributor.key);
    if (idx !== -1) existing[idx] = contributor;
    else existing.push(contributor);
    this.listFilterContributors.set(table, existing);
  }

  private addColumnContributor(table: string, contributor: ColumnContributor) {
    const existing = this.columnContributors.get(table) ?? [];
    const idx = existing.findIndex((c) => c.key === contributor.key);
    if (idx !== -1) {
      existing[idx] = contributor;
    } else {
      existing.push(contributor);
    }
    this.columnContributors.set(table, existing);
  }

  applyThemeOverrides(enabledModules: string[]) {
    applyThemeOverrides(
      enabledModules,
      this.modules,
      this.appliedThemeModules,
      this.savedThemeVars,
    );
  }

  hasOverrides(moduleName: string) {
    return this.queries.hasOverrides(moduleName);
  }

  getModulesWithLauncher(enabledModules: string[]) {
    return this.queries.getModulesWithLauncher(enabledModules);
  }

  getVisibleModules(enabledModules: string[], hiddenModules: string[] = []) {
    return this.queries.getVisibleModules(enabledModules, hiddenModules);
  }

  getOwnerModule(pathname: string, enabledModules: string[]) {
    return this.queries.getOwnerModule(pathname, enabledModules);
  }

  getShellModule(
    pathname: string,
    enabledModules: string[],
    focusModule?: string | null,
  ) {
    return this.queries.getShellModule(pathname, enabledModules, focusModule);
  }

  getAdoptedCoreNavItems(moduleName: string) {
    return this.queries.getAdoptedCoreNavItems(moduleName);
  }

  getBackgroundFeatures(moduleName: string, enabledModules: string[]) {
    return this.queries.getBackgroundFeatures(moduleName, enabledModules);
  }

  getKeptCoreNavItems(moduleName: string) {
    return this.queries.getKeptCoreNavItems(moduleName);
  }

  getBorrowedModules(moduleName: string | null) {
    return this.queries.getBorrowedModules(moduleName);
  }

  getShellNavItems(module: FrontendModule, focusModule?: string | null) {
    return this.queries.getShellNavItems(module, focusModule);
  }

  getStandaloneModules(enabledModules: string[]) {
    return this.queries.getStandaloneModules(enabledModules);
  }

  getModuleNav(moduleName: string) {
    return this.queries.getModuleNav(moduleName);
  }

  getSettingsSections(enabledModules: string[]) {
    return this.queries.getSettingsSections(enabledModules);
  }

  getSearchProviders(enabledModules: string[]) {
    return this.queries.getSearchProviders(enabledModules);
  }
}

export const moduleRegistry = new ModuleRegistry();

// The registry subscribes to the i18n config, not the other way around:
// `src/i18n/config.ts` is reachable from the anonymous attestation tree, and
// `check:public-bundle` forbids that tree from reaching the registry.
onCatalogLoaded((language, namespace, catalog) => {
  moduleRegistry.catalogLoaded(language, namespace, catalog);
});
