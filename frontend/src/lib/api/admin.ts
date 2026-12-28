import { api, getEveryPage } from "./client";
import type { components } from "@/types/api-generated";
import type { User, Uom, UomCategory } from "@/types";

export const usersApi = {
  getAll: async (): Promise<User[]> => {
    return getEveryPage<User>("/users");
  },

  getOrgMembers: async (params?: {
    include_assistants: boolean;
  }): Promise<User[]> => {
    return getEveryPage<User>("/users/org-members", params);
  },

  activate: async (userId: string): Promise<User> => {
    const response = await api.post<User>(`/users/${userId}/activate`);
    return response.data;
  },

  block: async (userId: string, reason?: string): Promise<User> => {
    const response = await api.post<User>(`/users/${userId}/block`, { reason });
    return response.data;
  },

  unblock: async (userId: string): Promise<User> => {
    const response = await api.post<User>(`/users/${userId}/unblock`);
    return response.data;
  },
};

export type SignInProvider = components["schemas"]["SignInProviderOut"];
export type SignInProviderDraft = components["schemas"]["SignInProviderIn"];
type SignInConnection = components["schemas"]["SignInConnection"];

export const signInProviderApi = {
  get: async (): Promise<SignInProvider> => {
    const response = await api.get<SignInProvider>("/admin/sign-in-provider");
    return response.data;
  },

  save: async (draft: SignInProviderDraft): Promise<SignInProvider> => {
    const response = await api.put<SignInProvider>(
      "/admin/sign-in-provider",
      draft,
    );
    return response.data;
  },

  /** Resolves when the provider accepts the connection as typed; saves nothing. */
  test: async (connection: SignInConnection): Promise<void> => {
    await api.post("/admin/sign-in-provider/test", connection);
  },
};

export type Backups = components["schemas"]["BackupsOut"];
export type Backup = components["schemas"]["BackupOut"];

export const backupsApi = {
  get: async (): Promise<Backups> => {
    const response = await api.get<Backups>("/admin/backups");
    return response.data;
  },

  order: async (): Promise<Backups> => {
    const response = await api.post<Backups>("/admin/backups/order");
    return response.data;
  },
};

export const uomsApi = {
  getAll: async (): Promise<Uom[]> => {
    return getEveryPage<Uom>("/uoms");
  },

  getCategories: async (): Promise<UomCategory[]> => {
    return getEveryPage<UomCategory>("/uoms/categories");
  },
};

type Role = components["schemas"]["RoleDTO"];

export const rolesApi = {
  list: async (): Promise<Role[]> => {
    return getEveryPage<Role>("/roles");
  },
  /** Who holds an organization's own role; a built-in level has no holder
   * rows (it lives on the member's `role`), so it is not asked here. */
  members: async (roleId: string): Promise<{ id: string }[]> => {
    return getEveryPage<{ id: string }>(`/roles/${roleId}/members`);
  },
};
