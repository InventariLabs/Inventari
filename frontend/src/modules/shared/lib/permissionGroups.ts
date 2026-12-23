/** One permission as a catalog lists it: its key and the keys that label it. */
export interface ListedPermission {
  key: string;
  label_key: string;
  description_key?: string | null;
}

/** Permissions as the server groups them: the core's own, then per module. */
interface ListedCatalog {
  system: ListedPermission[];
  modules: Array<{
    module: string;
    display_name?: string | null;
    requires?: string[];
    permissions: ListedPermission[];
  }>;
}

/** A run of permissions under one heading: the system group, then one per module. */
export interface PermissionGroup {
  id: string;
  /** Technical module name; absent for the system group. */
  module?: string;
  /** The manifest's name for the module, the label's last resort. */
  displayName?: string | null;
  /** Modules whose records this module's screens list. */
  requires?: string[];
  permissions: ListedPermission[];
}

/** How much of a group is granted — the state its header checkbox shows. */
export type GroupState = "none" | "some" | "all";

/**
 * System permissions that belong to a module of their own on every other
 * screen (the first-run choice, the launcher, the module store). The catalog
 * files them under "system" because the core declares them; the sections show
 * them under the module's name, where a reader looks for them.
 */
const SYSTEM_PERMISSION_MODULES: Record<string, string> = {
  "partners:": "partners",
};

function moduleOfSystemPermission(key: string): string | undefined {
  const prefix = Object.keys(SYSTEM_PERMISSION_MODULES).find((p) =>
    key.startsWith(p),
  );
  return prefix ? SYSTEM_PERMISSION_MODULES[prefix] : undefined;
}

/**
 * Split the catalog into the sections a permission list renders.
 *
 * Empty sections are dropped: a module that declares no permission has nothing
 * to offer, and an empty accordion is a promise of content that is not there.
 */
export function permissionGroups(
  catalog: ListedCatalog | undefined,
): PermissionGroup[] {
  if (!catalog) return [];
  const general = catalog.system.filter(
    (p) => !moduleOfSystemPermission(p.key),
  );
  const own = Object.values(SYSTEM_PERMISSION_MODULES)
    .filter((name) => !catalog.modules.some((m) => m.module === name))
    .map((name) => ({
      id: name,
      module: name,
      permissions: catalog.system.filter(
        (p) => moduleOfSystemPermission(p.key) === name,
      ),
    }));
  return [
    { id: "system", permissions: general },
    ...own,
    ...catalog.modules.map((m) => ({
      id: m.module,
      module: m.module,
      displayName: m.display_name,
      requires: m.requires,
      permissions: m.permissions,
    })),
  ].filter((g) => g.permissions.length > 0);
}

export function groupState(
  group: PermissionGroup,
  granted: ReadonlySet<string>,
): GroupState {
  const held = group.permissions.filter((p) => granted.has(p.key)).length;
  if (held === 0) return "none";
  return held === group.permissions.length ? "all" : "some";
}

/**
 * Filter a group's permissions by a search term over label and key. A term
 * that names the group itself keeps all of them.
 */
export function matchPermissions(
  permissions: ListedPermission[],
  term: string,
  labelOf: (permission: ListedPermission) => string,
  groupLabel = "",
): ListedPermission[] {
  const needle = term.trim().toLowerCase();
  if (!needle || groupLabel.toLowerCase().includes(needle)) return permissions;
  return permissions.filter(
    (p) =>
      labelOf(p).toLowerCase().includes(needle) ||
      p.key.toLowerCase().includes(needle),
  );
}
