import { useQuery, type QueryKey } from "@tanstack/react-query";
import { useModules } from "@/contexts/ModulesContext";

interface UseLauncherStatusBadgeArgs<TData> {
  queryKey: QueryKey;
  queryFn: () => Promise<TData>;
  /** Full-form key the tile translates with `{ count }` (e.g. "inventory:…"). */
  labelKey: string;
  staleTime: number;
  refetchInterval: number;
  extractCount: (data: TData) => number;
}

/**
 * Launcher-tile status badge: {count, labelKey} when the count is above zero,
 * {failed} when the read failed, otherwise null.
 */
export function useLauncherStatusBadge<TData>({
  queryKey,
  queryFn,
  labelKey,
  staleTime,
  refetchInterval,
  extractCount,
}: UseLauncherStatusBadgeArgs<TData>): {
  count: number;
  labelKey: string;
  /** The count could not be read; the tile says so instead of showing nothing. */
  failed?: boolean;
} | null {
  // While the module list is loading it holds the default install's guess, and
  // a badge query fired on that guess can ask an endpoint the organization does
  // not have (403).
  const { isLoading } = useModules();
  const { data, isError } = useQuery({
    queryKey,
    queryFn,
    staleTime,
    refetchInterval,
    retry: 1,
    enabled: !isLoading,
  });
  // A failed refresh outranks the last good answer: a cached zero must not keep
  // reading as "nothing to do".
  if (isError) return { count: 0, labelKey, failed: true };
  if (!data) return null;
  const count = extractCount(data);
  // CRITICAL: never render a "0" badge.
  if (count <= 0) return null;
  return { count, labelKey };
}
