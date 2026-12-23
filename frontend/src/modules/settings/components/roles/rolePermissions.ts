import type { TFunction } from "i18next";
import type { Role } from "@/modules/settings/hooks/useRoles";
import type {
  ListedPermission,
  PermissionGroup,
} from "@/modules/shared/lib/permissionGroups";

/**
 * What to call a role on screen.
 *
 * A built-in level's `name` is its slug — "user", "viewer" — because that is
 * what `User.role` stores. The members list has always shown these under
 * their proper names, and two screens naming the same level two ways is how
 * a reader concludes they are two levels. A custom role is named by whoever
 * wrote it and needs no translating.
 */
export function roleDisplayName(role: Role, t: TFunction<"common">): string {
  return role.is_system
    ? t(`settings.organization.memberRoles.${role.name}`, {
        defaultValue: role.name,
      })
    : role.name;
}

/**
 * What a role can do, in the areas it touches.
 *
 * The list row answers "what does this role do?" without opening anything,
 * which a row of thirty-three checkboxes never did — reading it meant scrolling
 * sideways and counting ticks.
 */
export interface RoleSummary {
  /** Total permissions held, including keys no enabled module declares. */
  count: number;
  /** Group ids the role touches, in catalog order. */
  areas: string[];
}

export function summarizeRole(
  role: Role,
  groups: PermissionGroup[],
): RoleSummary {
  const permissions = role.permissions ?? [];
  const granted = new Set(permissions);
  return {
    count: permissions.length,
    areas: groups
      .filter((g) => g.permissions.some((p) => granted.has(p.key)))
      .map((g) => g.id),
  };
}

/**
 * Permissions a role holds that no group offers.
 *
 * They come from a module that was disabled, or one whose manifest dropped the
 * key. The editor never shows them, so it must not drop them either: the saved
 * set is sent verbatim, and rebuilding it from the visible checkboxes alone
 * would silently revoke access the administrator never touched.
 */
export function invisiblePermissions(
  granted: ReadonlySet<string>,
  groups: PermissionGroup[],
): string[] {
  const known = new Set(groups.flatMap((g) => g.permissions.map((p) => p.key)));
  return [...granted].filter((key) => !known.has(key)).sort();
}

/**
 * The read permissions a role needs for the modules it grants and does not hold.
 *
 * A module's screens list its own records and those of the modules it requires
 * (stock takes list products and locations). A role granting stock-take actions
 * without those reads opens a screen that answers 403 on every list, so the
 * editor names the missing reads before the role is saved. Only a read the
 * catalog offers is named: one that cannot be granted here is not a thing to
 * warn about.
 */
export function missingReads(
  granted: ReadonlySet<string>,
  groups: PermissionGroup[],
): ListedPermission[] {
  const offered = new Map(
    groups.flatMap((g) => g.permissions.map((p) => [p.key, p] as const)),
  );
  const missing = new Map<string, ListedPermission>();
  for (const group of groups) {
    if (!group.module) continue;
    if (!group.permissions.some((p) => granted.has(p.key))) continue;
    for (const name of [group.module, ...(group.requires ?? [])]) {
      const key = `${name}:read`;
      const definition = offered.get(key);
      if (definition && !granted.has(key)) missing.set(key, definition);
    }
  }
  return [...missing.values()];
}
