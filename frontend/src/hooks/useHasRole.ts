/** Role gate for UI limited to some roles; superusers bypass. */
import { useCallback } from "react";
import { useAuthStore } from "@/store/authStore";

export function useHasRole(roles: string[]): boolean {
  const user = useAuthStore((s) => s.user);

  if (!user) return false;
  if (user.is_superuser === true) return true;

  // The backend types the role nullable (a user row mid-provisioning);
  // no role matches no gate, which is what the old `role: string` hid.
  return user.role != null && roles.includes(user.role);
}

/**
 * The same gate as a predicate for filtering lists; an empty or absent role list
 * means everyone.
 */
export function useRoleCheck(): (roles?: string[]) => boolean {
  const user = useAuthStore((s) => s.user);

  return useCallback(
    (roles?: string[]) => {
      if (!roles || roles.length === 0) return true;
      if (!user) return false;
      if (user.is_superuser === true) return true;
      return user.role != null && roles.includes(user.role);
    },
    [user],
  );
}
