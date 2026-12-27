import { Navigate } from "react-router-dom";
import { useOrganization } from "@/modules/settings/hooks/useOrganization";

/**
 * Redirects to /onboarding while `onboarding_completed` is false. Null or undefined
 * means the organization predates onboarding and counts as completed.
 */
export function OnboardingGuard({ children }: { children: React.ReactNode }) {
  const { data: org, isLoading, isFetching } = useOrganization();

  // A refetch in flight (e.g. right after OnboardingPage sets the profile) may still
  // hold a stale `onboarding_completed: false`, which would redirect back to
  // /onboarding.
  if (isLoading || isFetching || !org) return <>{children}</>;

  // Explicit false = new org that hasn't chosen a profile yet
  if (org.onboarding_completed === false) {
    return <Navigate to="/onboarding" replace />;
  }

  return <>{children}</>;
}
