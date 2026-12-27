import type { TFunction } from "i18next";

const KNOWN_ROLES: readonly string[] = [
  "owner",
  "admin",
  "manager",
  "user",
  "viewer",
];

/**
 * The stage role is a free label, so unknown (custom) values show raw, not as a
 * missing key.
 */
export function roleLabel(t: TFunction, role: string | null): string {
  // A null role on the wire is rendered like an unknown one.
  if (role != null && KNOWN_ROLES.includes(role)) {
    return t(`workflows.roles.${role}`, { defaultValue: role });
  }
  return role ?? "";
}
