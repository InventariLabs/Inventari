/**
 * Who may open which settings screen, decided once for the group. A screen opens
 * for the permission its API asks for to change what it shows: usually
 * `admin:access`, narrower keys as listed below. A screen not listed stays
 * administrator only.
 */

/** Sub-paths of /settings any signed-in member may open. */
const MEMBER_SETTINGS_SEGMENTS = new Set<string>([
  // The licence and the source link are owed to every user (AGPL-3.0 §13).
  "about",
  // Each person's own name, language and password.
  "profile",
]);

/** Sub-paths of /settings opened by a key of their own, not `admin:access`. */
const KEYED_SETTINGS_SEGMENTS = new Map<string, string>([
  // The five writes of /ai-connections ask for it; reading is any member's,
  // because every AI feature reads the connection it runs on.
  ["ai", "org:settings:write"],
  // Every route of /roles asks for it, reads included.
  ["roles", "system:config:write"],
]);

/** What a module-contributed section says about itself, as far as access goes. */
interface KeyedSection {
  path: string;
  permission?: string;
}

/**
 * The permission a /settings path needs, or `null` for any member. Matched by
 * first segment, so child routes inherit; a module section naming its own
 * `permission` is matched on its whole path, possibly two segments
 * (`modules/approvals`).
 */
export function settingsRoutePermission(
  pathname: string,
  sections: readonly KeyedSection[] = [],
): string | null {
  const rest = pathname
    .replace(/^\/settings\/?/, "")
    .replace(/\/+$/, "")
    .trim();

  // The index — the organisation's own profile — belongs to every member.
  if (rest === "") return null;

  const section = sections.find(
    (s) => s.permission && (rest === s.path || rest.startsWith(`${s.path}/`)),
  );
  if (section?.permission) return section.permission;

  const segment = rest.split("/")[0];
  if (MEMBER_SETTINGS_SEGMENTS.has(segment)) return null;
  return KEYED_SETTINGS_SEGMENTS.get(segment) ?? "admin:access";
}
