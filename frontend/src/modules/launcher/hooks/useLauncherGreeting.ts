import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "@/store/authStore";
import { readJson, writeJson } from "@/lib/localStorage";
import {
  useIsDemo,
  useOrganization,
} from "@/modules/settings/hooks/useOrganization";

/** One flag per person: the welcome is for the first visit on this device. */
const greetedKey = (userId: string) => `inventari:greeted:${userId}`;

/**
 * The first-visit answer per person, for the life of the page. Not component state:
 * finishing onboarding rebuilds the router and remounts the launcher, and the remount
 * would re-read the flag the first mount had written.
 */
const firstVisitThisPage = new Map<string, boolean>();

/** Forget the answers held for this page, as a fresh page load would. */
export function forgetFirstVisits(): void {
  firstVisitThisPage.clear();
}

function isFirstVisit(userId: string | null): boolean {
  if (userId === null) return false;
  let answer = firstVisitThisPage.get(userId);
  if (answer === undefined) {
    answer = !readJson<boolean>(greetedKey(userId), false);
    firstVisitThisPage.set(userId, answer);
  }
  return answer;
}

/**
 * The launcher's title and the line under it.
 *
 * The first visit is welcomed instead of "Welcome back", and told which organization
 * the person joined or, for its creator, set up. The answer is read once on mount and
 * kept for the page (see above), so a re-render or remount does not change it.
 *
 * The flag is written only once the organization has settled and its onboarding is
 * done: on a first login the launcher can mount for a moment before the person is sent
 * to onboarding, and that is no welcome.
 *
 * A public demo greets one way only: its visitor neither set the organization up nor
 * joined it, and the flag is per device.
 */
export function useLauncherGreeting(): { title: string; subtitle: string } {
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const { data: org, isFetching } = useOrganization();

  const userId = user?.id ? String(user.id) : null;
  const firstName = user?.full_name?.split(" ")[0] ?? undefined;
  const orgName = org?.name ?? user?.organization_name ?? undefined;

  const [firstVisit] = useState(() => isFirstVisit(userId));
  const isDemo = useIsDemo();
  // Right after onboarding the cached organization may still say onboarding is open,
  // until the refetch settles.
  const settled = !!org && !isFetching && org.onboarding_completed !== false;
  useEffect(() => {
    if (userId && settled) writeJson(greetedKey(userId), true);
  }, [userId, settled]);

  const title = !firstName
    ? t("launcher:launcher.title", "Home")
    : firstVisit || isDemo
      ? t("launcher:launcher.welcome", "Welcome, {{name}}", { name: firstName })
      : t("launcher:launcher.welcomeBack", "Welcome back, {{name}}", {
          name: firstName,
        });
  // The founder did not join: registration made the organization for them.
  const founded = !!org?.created_by && String(org.created_by) === userId;
  const subtitle =
    firstVisit && orgName && !isDemo
      ? founded
        ? t(
            "launcher:launcher.createdOrganization",
            "You set up {{organization}}",
            { organization: orgName },
          )
        : t(
            "launcher:launcher.joinedOrganization",
            "You have joined {{organization}}",
            { organization: orgName },
          )
      : t("launcher:launcher.workspaceOverview", "Your workspace overview");

  return { title, subtitle };
}
