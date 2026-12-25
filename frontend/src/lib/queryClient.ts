import { QueryClient } from "@tanstack/react-query";
import { shouldRetryQuery } from "@/lib/errors";

/**
 * Shared QueryClient singleton. Outside main.tsx so that code outside React
 * (authStore) can clear the cache on auth changes: a new login must not see the
 * previous user's queries.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: shouldRetryQuery,
      refetchOnWindowFocus: false,
      staleTime: 1000 * 60 * 5,
    },
  },
});
