import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { aiConnectionsApi } from "@/lib/api/aiConnections";
import { queryKeys } from "@/hooks/queries/keys";
import { useAppMutation } from "@/lib/api/mutationFactory";
import type {
  AiBindingRequest,
  AiConnectionDraft,
  AiConnectionUpdate,
  AiPurpose,
} from "@/types/ai";

// ─── Queries ─────────────────────────────────────────────────────────────────

export function useAiConnections() {
  return useQuery({
    queryKey: queryKeys.aiConnections.all,
    queryFn: () => aiConnectionsApi.list(),
  });
}

export function useAiPurposes() {
  return useQuery({
    queryKey: queryKeys.aiConnections.purposes,
    queryFn: () => aiConnectionsApi.listPurposes(),
  });
}

/**
 * Whether the image automation can run in this organization.
 *
 * `usable` is the backend's verdict that the purpose will run: its connection
 * has the capability and did not fail its test, or, with none chosen, the env
 * fallback serves. `bound_connection_id` is only the organization's choice.
 *
 * Without purposes the answer is false, so the caller must check its query's
 * state before presenting that as a fact.
 */
export function isVisionConfigured(purposes: AiPurpose[] | undefined) {
  return (
    !!purposes &&
    purposes.some(
      (purpose) => purpose.key === "vision.extract" && purpose.usable,
    )
  );
}

// ─── Mutations ───────────────────────────────────────────────────────────────

const invalidateAiCaches = (qc: ReturnType<typeof useQueryClient>) => {
  qc.invalidateQueries({ queryKey: queryKeys.aiConnections.all });
  qc.invalidateQueries({ queryKey: queryKeys.aiConnections.purposes });
  qc.invalidateQueries({ queryKey: queryKeys.aiConnections.bindings });
};

export function useCreateAiConnection(errorFallback?: string) {
  return useAppMutation(
    (vars: AiConnectionDraft) => aiConnectionsApi.create(vars),
    invalidateAiCaches,
    { errorFallback },
  );
}

export function useUpdateAiConnection(errorFallback?: string) {
  return useAppMutation(
    (vars: { id: string; data: AiConnectionUpdate }) =>
      aiConnectionsApi.update(vars.id, vars.data),
    invalidateAiCaches,
    { errorFallback },
  );
}

export function useDeleteAiConnection(errorFallback?: string) {
  return useAppMutation(
    (id: string) => aiConnectionsApi.delete(id),
    invalidateAiCaches,
    { errorFallback },
  );
}

export function useSetAiBinding(errorFallback?: string) {
  const qc = useQueryClient();
  return useAppMutation(
    (vars: AiBindingRequest) => aiConnectionsApi.setBinding(vars),
    invalidateAiCaches,
    {
      errorFallback,
      // Optimistic: the select is controlled by the purposes query and would
      // snap back to the old value until the refetch lands. Only the
      // organization's choice is written; `usable` is the backend's verdict and
      // is left to the refetch.
      onMutate: async (vars) => {
        await qc.cancelQueries({ queryKey: queryKeys.aiConnections.purposes });
        const previous = qc.getQueryData<AiPurpose[]>(
          queryKeys.aiConnections.purposes,
        );
        qc.setQueryData<AiPurpose[]>(queryKeys.aiConnections.purposes, (old) =>
          (old ?? []).map((p) =>
            p.key === vars.purpose_key
              ? { ...p, bound_connection_id: vars.connection_id }
              : p,
          ),
        );
        return { previous };
      },
      // Rollback only on error, where the factory shows the toast. On success
      // the refetch replaces the optimistic value.
      onSettled: (_data, error, _vars, context) => {
        const ctx = context as { previous?: AiPurpose[] } | undefined;
        if (error && ctx?.previous) {
          qc.setQueryData(queryKeys.aiConnections.purposes, ctx.previous);
        }
      },
    },
  );
}

/**
 * Test a connection draft before saving.
 *
 * The backend checks the credentials, then sends one real request through the
 * feature's own parser, so the result says whether this model can do the job.
 * Nothing is stored, so no cache is invalidated.
 */
export function useTestAiConnection() {
  return useMutation({
    mutationFn: (
      vars: Pick<
        AiConnectionDraft,
        "provider" | "api_key" | "api_base_url" | "model_name" | "capabilities"
      >,
    ) => aiConnectionsApi.test(vars),
  });
}
