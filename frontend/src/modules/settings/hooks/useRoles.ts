/**
 * The organization's roles (GET /api/v1/roles) and the hooks that change them.
 * Every route behind them asks for `system:config:write`, so the screen opens
 * to that key (SettingsShell, `components/settingsAccess.ts`).
 */
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { components } from "@/types/api-generated";
import { queryKeys } from "@/hooks/queries/keys";
import { api, getEveryPage } from "@/lib/api/client";
import { invalidation } from "@/lib/api/invalidation";
import { useAuthStore } from "@/store/authStore";

export type Role = components["schemas"]["RoleDTO"];

/** Somebody holding a role: enough to name them on the refusal. */
export type RoleHolder = components["schemas"]["RoleHolderDTO"];

/** One permission as the backend defines it — see `PermissionDef` in
 *  `backend/app/core/module_manifest_schema.py`. */
export interface PermissionDefinition {
  key: string;
  label_key: string;
  description_key: string | null;
  default_roles: string[];
}

/** Grouped permissions for the matrix: system first, then one group per
 *  module the organisation has enabled. */
export interface PermissionCatalog {
  system: PermissionDefinition[];
  modules: Array<{
    module: string;
    /** The manifest's name; null when the registry does not know the module. */
    display_name?: string | null;
    /** Modules whose records this module's screens list. */
    requires?: string[];
    permissions: PermissionDefinition[];
  }>;
}

/**
 * Not exported: the shared client lives in @/lib/api/admin, and a second
 * exported one would let two screens ask two servers.
 */
const rolesApi = {
  list: async (): Promise<Role[]> => {
    return getEveryPage<Role>("/roles");
  },
  create: async (data: {
    name: string;
    permissions: string[];
  }): Promise<Role> => {
    const r = await api.post<Role>("/roles", data);
    return r.data;
  },
  updatePermissions: async (
    roleId: string,
    permissions: string[],
  ): Promise<Role> => {
    const r = await api.put<Role>(`/roles/${roleId}/permissions`, {
      permissions,
    });
    return r.data;
  },
  rename: async (roleId: string, name: string): Promise<Role> => {
    const r = await api.patch<Role>(`/roles/${roleId}`, { name });
    return r.data;
  },
  remove: async (roleId: string): Promise<void> => {
    await api.delete(`/roles/${roleId}`);
  },
  members: async (roleId: string): Promise<RoleHolder[]> => {
    return getEveryPage<RoleHolder>(`/roles/${roleId}/members`);
  },
  permissionCatalog: async (): Promise<PermissionCatalog> => {
    const r = await api.get<PermissionCatalog>("/roles/permission-catalog");
    return r.data;
  },
};

export function useRoles(enabled = true) {
  return useQuery({
    // The mutations below invalidate the "roles" prefix, which refreshes every
    // picker that reads this hook.
    queryKey: queryKeys.roles.all,
    queryFn: () => rolesApi.list(),
    staleTime: 30_000,
    enabled,
  });
}

export function useCreateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: rolesApi.create,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.roles.all });
      // The rights of the session doing the editing may be among those just
      // changed; they live in the auth store, filled once at boot.
      void useAuthStore.getState().refreshUser();
    },
  });
}

export function useUpdateRolePermissions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      roleId,
      permissions,
    }: {
      roleId: string;
      permissions: string[];
    }) => rolesApi.updatePermissions(roleId, permissions),
    onSuccess: () => {
      invalidation.rights(qc);
      // See useCreateRole: this session's own rights may have changed.
      void useAuthStore.getState().refreshUser();
    },
  });
}

export function useRenameRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ roleId, name }: { roleId: string; name: string }) =>
      rolesApi.rename(roleId, name),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.roles.all });
      // See useCreateRole: this session's own rights may have changed.
      void useAuthStore.getState().refreshUser();
    },
  });
}

export function useDeleteRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (roleId: string) => rolesApi.remove(roleId),
    onSuccess: (_removed, roleId) => {
      invalidation.rights(qc, roleId);
      // See useCreateRole: this session's own rights may have changed.
      void useAuthStore.getState().refreshUser();
    },
  });
}

/** Who holds a role; pass null to ask nothing. */
export function useRoleMembers(roleId: string | null) {
  return useQuery({
    queryKey: queryKeys.roles.members(roleId),
    queryFn: () => rolesApi.members(roleId as string),
    enabled: !!roleId,
  });
}

/**
 * The permission catalog the role editor renders.
 *
 * Read from the server, not copied here: a module's permission missing from a
 * copy could never be granted. It lists only the modules the organisation runs.
 */
export function usePermissionCatalog() {
  return useQuery({
    queryKey: queryKeys.roles.permissionCatalog,
    queryFn: () => rolesApi.permissionCatalog(),
    staleTime: 5 * 60_000,
  });
}
