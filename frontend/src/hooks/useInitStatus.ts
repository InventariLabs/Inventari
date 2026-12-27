import { useQuery } from "@tanstack/react-query";
import { authApi, type InitStatus } from "@/lib/api/auth";
import { queryKeys } from "@/hooks/queries/keys";

/**
 * Whether any user exists (first-user setup vs. access request on `RegisterPage`)
 * and, on a public demo, its mail inbox (`LoginPage`). In core, as self-hosted
 * `/register` needs it.
 */
export function useInitStatus(enabled = true) {
  return useQuery<InitStatus>({
    queryKey: queryKeys.admin.initStatus,
    queryFn: () => authApi.getInitStatus(),
    enabled,
    staleTime: Infinity,
  });
}

/** Whether the installation has turned signing in with a password off. */
export const passwordsAreOff = (status: InitStatus | undefined) =>
  status?.passwords_enabled === false;
