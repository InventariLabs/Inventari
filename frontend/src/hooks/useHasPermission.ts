/**
 * Whether the user holds a permission, from GET /auth/me. Admin and superuser
 * bypass, as `UserContextDTO.has_permission` does on the backend, even if the
 * payload is stale.
 *
 * `permissions` is undefined until /auth/me resolves, and on user objects from
 * endpoints that do not compute it; then only admins pass. Not loaded is not told
 * from not held (fails closed, preferring a control that appears late to one
 * withdrawn). Code that would say "you lack X" at first paint should check
 * `user.permissions !== undefined` itself.
 */
import { useAuthStore } from "@/store/authStore";
import type { User } from "@/types";

export function useHasPermission(permission: string): boolean {
  const user = useAuthStore((s) => s.user);
  return holdsPermission(user, permission);
}

/** The same answer for a user in hand, for keys only known at render time. */
export function holdsPermission(
  user: Pick<User, "role" | "is_superuser" | "permissions"> | null,
  permission: string,
): boolean {
  if (!user) return false;

  if (user.role === "admin" || user.is_superuser === true) return true;

  return user.permissions?.includes(permission) ?? false;
}

/** The hook's answer where no hook can run: a module's `searchProvider`. */
export function signedInHolds(permission: string): boolean {
  return holdsPermission(useAuthStore.getState().user, permission);
}
