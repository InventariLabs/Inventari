import { useQuery, type QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { useAppMutation } from "@/lib/api/mutationFactory";
import { assistantsApi } from "../api";
import type {
  AssistantCreate,
  AssistantKeyCreate,
  AssistantRole,
  AssistantUpdate,
} from "../types";

export function useAssistants() {
  return useQuery({
    queryKey: queryKeys.apiKeys.assistants,
    queryFn: assistantsApi.getAll,
  });
}

/** What an assistant may be given; a role made since is offered on return. */
export function useAssistantChoices() {
  return useQuery({
    queryKey: queryKeys.apiKeys.assistantChoices,
    queryFn: assistantsApi.getChoices,
    refetchOnMount: "always",
  });
}

/**
 * An assistant is named beside people (requesters, the journal) and holds a
 * role beside them, so a change to one reaches more than this section.
 */
function assistantChanged(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: queryKeys.apiKeys.all });
  qc.invalidateQueries({ queryKey: queryKeys.users.orgMembers });
  qc.invalidateQueries({ queryKey: queryKeys.auditLog.members });
  qc.invalidateQueries({ queryKey: queryKeys.roles.all });
}

export function useCreateAssistant() {
  return useAppMutation(
    (data: AssistantCreate) => assistantsApi.create(data),
    assistantChanged,
  );
}

export function useUpdateAssistant() {
  return useAppMutation(
    ({ id, ...data }: { id: string } & AssistantUpdate) =>
      assistantsApi.update(id, data),
    assistantChanged,
  );
}

export function useSetAssistantRole() {
  return useAppMutation(
    ({ id, role }: { id: string; role: AssistantRole }) =>
      assistantsApi.setRole(id, role),
    assistantChanged,
  );
}

export function useCreateAssistantKey() {
  return useAppMutation(
    ({ id, ...data }: { id: string } & AssistantKeyCreate) =>
      assistantsApi.createKey(id, data),
    (qc) => {
      qc.invalidateQueries({ queryKey: queryKeys.apiKeys.all });
    },
  );
}
