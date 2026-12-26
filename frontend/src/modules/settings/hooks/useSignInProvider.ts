import { useMutation, useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { signInProviderApi } from "@/lib/api/admin";
import { useAppMutation } from "@/lib/api/mutationFactory";

export function useSignInProvider(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.admin.signInProvider,
    queryFn: () => signInProviderApi.get(),
    enabled,
  });
}

export function useSaveSignInProvider() {
  return useAppMutation(
    signInProviderApi.save,
    (queryClient, saved) => {
      queryClient.setQueryData(queryKeys.admin.signInProvider, saved);
      // The sign-in screen's button and password form are read from here.
      void queryClient.invalidateQueries({
        queryKey: queryKeys.admin.initStatus,
      });
    },
    // The page's save bar says why.
    { silentError: true },
  );
}

export function useTestSignInProvider() {
  return useMutation({ mutationFn: signInProviderApi.test });
}
