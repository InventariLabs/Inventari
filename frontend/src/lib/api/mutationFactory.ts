import { useCallback, useRef } from "react";
import {
  useMutation,
  useQueryClient,
  type QueryClient,
  type UseMutationOptions,
  type UseMutationResult,
  type UseMutateFunction,
} from "@tanstack/react-query";
import { toast } from "sonner";
import i18n from "@/i18n/config";
import { apiErrorStatus, extractApiError } from "@/lib/errors";

type InvalidationFn<TData = unknown, TVars = unknown> = (
  queryClient: QueryClient,
  data: TData,
  vars: TVars,
) => void;

type AppMutationOptions<TData, TVars> = Omit<
  UseMutationOptions<TData, Error, TVars>,
  "mutationFn" | "onSuccess"
> & {
  /**
   * Shown when the request fails and the API sends no reason of its own;
   * without it, the generic sentence is.
   */
  errorFallback?: string;
  /**
   * Fail without a word. Only for mutations whose failure is not news to the
   * reader (background refreshes, best-effort bookkeeping).
   */
  silentError?: boolean;
};

/**
 * `useMutation` with cache invalidation on success and a failure the reader
 * can see.
 *
 * A 404 or a 409 means the screen was behind the server, so either one marks
 * every cached answer stale: what is on screen refetches at once, the rest when
 * the reader opens it. `invalidate` does not run then. It is a success
 * continuation, which may upload the files waiting for a created id or patch
 * caches with the response body.
 *
 * A mutation that fails silently looks saved, so a failure becomes a toast (the
 * API's own message, or `errorFallback`) unless it already has somewhere to go:
 *
 * - `mutate(vars, { onError })`, or an `onError` in the options passed here:
 *   the caller handles it. The one on the call is dropped, and nothing is said,
 *   when the component unmounts or calls `mutate` again before the answer.
 * - `mutateAsync(vars)`: the error goes to whoever awaited it.
 * - `silentError: true`: nothing is said, by choice.
 */
export function useAppMutation<TData = unknown, TVars = void>(
  mutationFn: (vars: TVars) => Promise<TData>,
  invalidate: InvalidationFn<TData, TVars>,
  options?: AppMutationOptions<TData, TVars>,
): UseMutationResult<TData, Error, TVars> {
  const queryClient = useQueryClient();
  const { errorFallback, silentError, ...mutationOptions } = options ?? {};

  const result = useMutation<TData, Error, TVars>({
    mutationFn,
    onSuccess: (data: TData, vars: TVars) => {
      invalidate(queryClient, data, vars);
    },
    ...mutationOptions,
    // After the spread, so that the refresh happens whether or not the caller
    // has an `onError` of its own, which still runs.
    onError: (error, vars, onMutateResult, mutationContext) => {
      const status = apiErrorStatus(error);
      if (status === 404 || status === 409) {
        queryClient.invalidateQueries();
      }
      mutationOptions.onError?.(error, vars, onMutateResult, mutationContext);
    },
  });

  // The wrapper must stay referentially stable, as React Query's own `mutate`
  // is: callers put it in effect dependencies. Hence the ref.
  const latest = useRef({
    result,
    silentError,
    errorFallback,
    mutationOptions,
  });
  latest.current = { result, silentError, errorFallback, mutationOptions };

  // Typed with the library's own arguments: `mutate` takes a union of argument
  // tuples, which a hand-written (vars, options?) callback does not satisfy.
  const mutate = useCallback<UseMutateFunction<TData, Error, TVars>>(
    (...args) => {
      const [, callOptions] = args;
      const current = latest.current;
      const handled =
        current.silentError ||
        Boolean(callOptions?.onError) ||
        Boolean(current.mutationOptions.onError);
      if (handled) {
        current.result.mutate(...args);
        return;
      }
      // Each call's own promise: React Query drops the callbacks handed to
      // `mutate` once the component unmounts or `mutate` is called again.
      current.result.mutateAsync(...args).catch((error: unknown) => {
        toast.error(
          extractApiError(
            error,
            current.errorFallback ?? i18n.t("common:errors.actionFailed"),
          ),
        );
      });
    },
    [],
  );

  return { ...result, mutate };
}
