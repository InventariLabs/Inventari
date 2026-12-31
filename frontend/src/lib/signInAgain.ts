import i18next from "i18next";
import { toast } from "sonner";

import { extractApiErrorCode, extractApiErrorField } from "@/lib/errors";
import { readSessionJson, writeSessionJson } from "@/lib/localStorage";

const UNSAVED_KEY = "signed-in-again-unsaved";
// Long enough for the refused save to raise its own message first.
const OFFER_DELAY_MS = 100;

let _raising: ReturnType<typeof setTimeout> | undefined;
let _offer: string | number | undefined;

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
 * Leaves for the provider, which brings the person back to this page. Not over
 * a form that holds unsaved work: `offerSignIn` is for that. `replace`, so that
 * Back from the provider does not land on a page that sends there again.
 */
export function goToProvider(startUrl: string): void {
  const { pathname, search, hash } = window.location;
  const query = new URLSearchParams({ next: `${pathname}${search}${hash}` });
  window.location.replace(`${startUrl}?${query}`);
}

/**
 * Offers the sign-in beside a page that holds unsaved work, which leaving would
 * drop: the new tab opens the session, and this page saves in it. The newest
 * message covers the ones before it, so the offer comes after the message of
 * the save that was refused, each time.
 */
export function offerSignIn(startUrl: string): void {
  withdrawSignInOffer();
  _raising = setTimeout(() => {
    _offer = toast.warning(i18next.t("common:errors.signInBesideTitle"), {
      description: i18next.t("common:errors.signInBesideBody"),
      duration: Infinity,
      action: {
        label: i18next.t("common:errors.signInBeside"),
        onClick: (event) => {
          // The offer has to outlast a new tab closed without signing in.
          event.preventDefault();
          // `noopener` also keeps this tab's stored drafts out of the new one.
          window.open(startUrl, "_blank", "noopener");
        },
      },
    });
  }, OFFER_DELAY_MS);
}

/** For a page that has a session again, or has been signed out. */
export function withdrawSignInOffer(): void {
  clearTimeout(_raising);
  if (_offer !== undefined) toast.dismiss(_offer);
  _offer = undefined;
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
