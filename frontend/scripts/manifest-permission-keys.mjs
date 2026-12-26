/**
 * The i18n keys a backend manifest declares implicitly.
 *
 * For a permission written as a bare string (`"stats:export"`) the backend
 * synthesises `<module>:permissions.<action>` (PermissionDef in
 * module_manifest_schema.py), which a scan for `*_key` values misses.
 *
 * Its own file because check-i18n-keys.mjs runs its work at import time, so a
 * spec cannot import from it.
 */
export function shorthandPermissionKeys(permissions, moduleName) {
  const out = [];
  for (const entry of permissions) {
    if (typeof entry !== "string") continue;
    const [namespace, ...rest] = entry.split(":");
    if (rest.length === 0) continue;
    // Another module's key (`recipes` naming `items:read`) declares a
    // dependency; the system section defines it, so no translation is owed.
    if (namespace !== moduleName) continue;
    out.push(`${namespace}:permissions.${rest.join("_")}`);
  }
  return out;
}
