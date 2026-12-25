import { api, getEveryPage } from "@/lib/api/client";
import type {
  ApiKey,
  ApiKeyCapabilities,
  ApiKeyCreate,
  ApiKeyCreated,
  Assistant,
  AssistantChoices,
  AssistantCreate,
  AssistantCreated,
  AssistantKeyCreate,
  AssistantRole,
  AssistantUpdate,
} from "./types";

export const apiKeysApi = {
  getAll: async (): Promise<ApiKey[]> => {
    return getEveryPage<ApiKey>("/api-keys");
  },

  getCapabilities: async (): Promise<ApiKeyCapabilities> => {
    const response = await api.get<ApiKeyCapabilities>(
      "/api-keys/capabilities",
    );
    return response.data;
  },

  create: async (data: ApiKeyCreate): Promise<ApiKeyCreated> => {
    const response = await api.post<ApiKeyCreated>("/api-keys", data);
    return response.data;
  },

  revoke: async (id: string): Promise<void> => {
    await api.delete(`/api-keys/${id}`);
  },
};

export const assistantsApi = {
  getAll: async (): Promise<Assistant[]> => {
    return getEveryPage<Assistant>("/api-keys/assistants");
  },

  getChoices: async (): Promise<AssistantChoices> => {
    const response = await api.get<AssistantChoices>(
      "/api-keys/assistants/choices",
    );
    return response.data;
  },

  create: async (data: AssistantCreate): Promise<AssistantCreated> => {
    const response = await api.post<AssistantCreated>(
      "/api-keys/assistants",
      data,
    );
    return response.data;
  },

  update: async (id: string, data: AssistantUpdate): Promise<void> => {
    await api.patch(`/api-keys/assistants/${id}`, data);
  },

  createKey: async (
    id: string,
    data: AssistantKeyCreate,
  ): Promise<ApiKeyCreated> => {
    const response = await api.post<ApiKeyCreated>(
      `/api-keys/assistants/${id}/keys`,
      data,
    );
    return response.data;
  },

  /** An assistant's level or role is set where every member's is. */
  setRole: async (id: string, role: AssistantRole): Promise<void> => {
    await api.patch(`/organizations/my/members/${id}/role`, role);
  },
};
