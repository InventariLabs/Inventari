import { focusManager, QueryClient } from "@tanstack/react-query";
import { shouldRetryQuery } from "@/lib/errors";

// A window beside another one is never hidden, so clicking back into it is a
// `focus` event only, which React Query does not listen to on its own. Nothing
// refetches on either unless it asks: a list another person can change sets
// `refetchOnWindowFocus: "always"`; a record a form is seeded from does not.
focusManager.setEventListener((onFocus) => {
  const listener = () => onFocus();
  window.addEventListener("visibilitychange", listener);
  window.addEventListener("focus", listener);
  return () => {
    window.removeEventListener("visibilitychange", listener);
    window.removeEventListener("focus", listener);
  };
});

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
