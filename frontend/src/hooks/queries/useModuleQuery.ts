import {
  useQuery,
  type UseQueryOptions,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useModules } from "@/contexts/ModulesContext";

/**
 * `useQuery` that is disabled while the module is not enabled; put any further
 * condition in `extraEnabled`.
 *
 * @example
 * // Simple
 * return useModuleQuery("partners", {
 *   queryKey: [...queryKeys.partners.all, params],
 *   queryFn: () => partnersApi.list(params),
 * });
 *
 * @example
 * // With extra condition
 * return useModuleQuery("recipes", {
 *   queryKey: queryKeys.recipes.detail(id!),
 *   queryFn: () => recipesApi.getById(id!),
 *   extraEnabled: !!id,
 * });
 */
export function useModuleQuery<
  TData = unknown,
  TError = Error,
  TQueryKey extends readonly unknown[] = readonly unknown[],
>(
  moduleName: string,
  options: Omit<UseQueryOptions<TData, TError, TData, TQueryKey>, "enabled"> & {
    /** Additional condition ANDed with the module-enabled check. */
    extraEnabled?: boolean;
  },
): UseQueryResult<TData, TError> {
  const { isModuleEnabled, isLoading } = useModules();
  const { extraEnabled, ...queryOptions } = options;

  return useQuery<TData, TError, TData, TQueryKey>({
    ...queryOptions,
    // While the module list loads it is only the default guess; firing on it can
    // 403 a module the org lacks.
    enabled:
      !isLoading && isModuleEnabled(moduleName) && (extraEnabled ?? true),
  });
}
