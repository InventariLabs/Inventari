import { extractApiErrorCode, extractApiErrorField } from "@/lib/errors";
import { readSessionJson, writeSessionJson } from "@/lib/localStorage";

const UNSAVED_KEY = "signed-in-again-unsaved";

/**
 * Where the server sends a session that owes the sign-in provider a new
 * sign-in. Null for any other failure, and while the provider's button is
 * hidden: the sign-in screen is the way on then.
 */
export function signInAgainUrl(error: unknown): string | null {
  return extractApiErrorCode(error) === "SIGN_IN_AGAIN"
    ? extractApiErrorField(error, "start_url")
    : null;
}

/**
 * Leaves for the provider, which brings the person back to this page. The
 * browser asks first while a form holds unsaved work. `replace`, so that Back
 * from the provider does not land on a page that sends there again.
 */
export function goToProvider(startUrl: string): void {
  const { pathname, search, hash } = window.location;
  const query = new URLSearchParams({ next: `${pathname}${search}${hash}` });
  window.location.replace(`${startUrl}?${query}`);
}

/** Kept in the tab, because leaving takes the page that could say it. */
export function noteUnsavedWork(): void {
  writeSessionJson(UNSAVED_KEY, true);
}

/** Whether work was lost on the way to the provider; asked once. */
export function takeUnsavedNote(): boolean {
  const noted = readSessionJson(UNSAVED_KEY, false);
  if (noted) writeSessionJson(UNSAVED_KEY, false);
  return noted;
}
