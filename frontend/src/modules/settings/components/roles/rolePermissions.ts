import type { TFunction } from "i18next";
import type { Role } from "@/modules/settings/hooks/useRoles";
import type {
  ListedPermission,
  PermissionGroup,
} from "@/modules/shared/lib/permissionGroups";

/**
 * What to call a role on screen. A built-in level's `name` is the slug
 * `User.role` stores ("user", "viewer"), so it is translated with the members
 * list's keys. A custom role is shown as named.
 */
export function roleDisplayName(role: Role, t: TFunction<"common">): string {
  return role.is_system
    ? t(`settings.organization.memberRoles.${role.name}`, {
        defaultValue: role.name,
      })
    : role.name;
}

/** What a role can do, in the areas it touches, for its row in the list. */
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
 * Permissions a role holds that no group offers: from a disabled module, or a
 * key its manifest dropped.
 *
 * The editor does not show them, and the saved set is sent verbatim, so the
 * caller has to add them back or the save revokes access the administrator
 * never touched.
 */
export function invisiblePermissions(
  granted: ReadonlySet<string>,
  groups: PermissionGroup[],
): string[] {
  const known = new Set(groups.flatMap((g) => g.permissions.map((p) => p.key)));
  return [...granted].filter((key) => !known.has(key)).sort();
}

/**
 * The read permissions the modules a role grants need and the role does not
 * hold.
 *
 * A module's screens list its own records and those of the modules it requires
 * (stock takes list products and locations), and without those reads every such
 * list answers 403. Only a read the catalog offers is named.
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
