import { create } from "zustand";
import type { User } from "../types";
import { authApi } from "@/lib/api/auth";
import { tokenStore } from "../lib/api/client";
import { queryClient } from "@/lib/queryClient";
import i18n from "../i18n/config";
import { takeLanguageChoice } from "../i18n/languageChoice";
import { logger } from "@/utils/logger";
import { apiErrorStatus, isServerRefusal } from "@/lib/errors";
import { useScanStore } from "./scanStore";
import { clearRecentItems } from "@/lib/recentItems";
import { forgetLostAnswers } from "@/lib/api/idempotency";
import { signInAgainUrl } from "@/lib/signInAgain";

let _checkAuthPromise: Promise<void> | null = null;

// The registration forms carry no language picker: the language the UI already
// speaks is the choice, as the two-letter code the backend takes.
const currentLanguage = (): string => (i18n.language || "en").substring(0, 2);

/**
 * What follows a session the server has just issued, whichever way it was
 * asked for: the password form or the demo's one-click sandbox.
 */
async function enterSession(accessToken: string): Promise<User> {
  tokenStore.set(accessToken);
  // Before fetching as the new user: guards and pages would otherwise render
  // the previous session's cached data.
  queryClient.clear();
  forgetLostAnswers();
  const user = await authApi.getMe();

  // A language picked on the sign-in screen wins over the account's stored
  // preference and is saved to the account; an account without a preference
  // takes the one this browser shows. Awaited both times: catalogs load per
  // language, and what the caller says next (the sign-in toast) must be
  // composed in the new one.
  const chosen =
    takeLanguageChoice() ??
    (user.preferred_language ? null : currentLanguage());
  if (chosen && chosen !== user.preferred_language) {
    await i18n.changeLanguage(chosen);
    authApi.updateLanguage(chosen).catch((error) => {
      logger.error("Failed to save language preference:", error);
    });
  } else if (user.preferred_language) {
    await i18n.changeLanguage(user.preferred_language);
  }
  return user;
}

/** Why a session was ended on purpose, for the sign-in screen to say. */
export type SignOutReason = "passwordChanged" | "sessionEnded";

export interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  /** The session check got no answer — the shell owes an outage, not the sign-in form. */
  authUnavailable: boolean;
  /**
   * Set by a sign-out the reader did not ask for, read by the sign-in screen,
   * cleared by the next sign-in. Neither a sign-out without a reason nor
   * "sessionEnded" replaces a reason already standing: the refusals that
   * follow a password change end the same session a second time.
   */
  signOutReason: SignOutReason | null;
  /**
   * Where a page that needs a session sends the reader instead of the sign-in
   * screen: the session found at boot owes the provider a new sign-in.
   */
  signInAgainAt: string | null;

  login: (email: string, password: string) => Promise<void>;
  /** The public demo's one-click sign-in; `fresh` starts over with a new organization. */
  openDemoSandbox: (fresh?: boolean) => Promise<void>;
  register: (
    email: string,
    password: string,
    fullName?: string,
    inviteCode?: string,
  ) => Promise<void>;
  requestRegistration: (email: string, fullName?: string) => Promise<void>;
  completeRegistration: (
    token: string,
    password: string,
    fullName?: string,
  ) => Promise<void>;
  logout: (reason?: SignOutReason) => Promise<void>;
  checkAuth: () => Promise<void>;
  /** Rename the signed-in person; every place showing them follows at once. */
  saveFullName: (fullName: string) => Promise<void>;
  /**
   * Replace the password, then end the session with the reason the sign-in
   * screen gives. The server refuses every token minted before the change, and
   * one minted in the same second counts as older, so signing straight back in
   * would be refused.
   */
  changePassword: (
    currentPassword: string,
    newPassword: string,
  ) => Promise<void>;
  /**
   * Re-read the identity, permissions included, without a page reload. Every
   * gate reads `user.permissions`, which is otherwise filled only at boot, so
   * an administrator editing their own role would keep the old rights. Quiet
   * on failure: a failed refresh must not end a working session.
   */
  refreshUser: () => Promise<void>;
}

export const useAuthStore = create<AuthState>()((set, get) => ({
  user: null,
  isAuthenticated: false,
  isLoading: true,
  authUnavailable: false,
  signOutReason: null,
  signInAgainAt: null,

  login: async (email: string, password: string) => {
    const tokens = await authApi.login({ username: email, password });
    const user = await enterSession(tokens.access_token);
    set({
      user,
      isAuthenticated: true,
      authUnavailable: false,
      signOutReason: null,
      signInAgainAt: null,
    });
  },

  openDemoSandbox: async (fresh = false) => {
    const tokens = await authApi.openDemoSandbox(fresh, currentLanguage());
    const user = await enterSession(tokens.access_token);
    set({
      user,
      isAuthenticated: true,
      authUnavailable: false,
      signOutReason: null,
      signInAgainAt: null,
    });
  },

  register: async (
    email: string,
    password: string,
    fullName?: string,
    inviteCode?: string,
  ) => {
    await authApi.register({
      email,
      password,
      full_name: fullName,
      invite_code: inviteCode,
      preferred_language: currentLanguage(),
    });
  },

  requestRegistration: async (email: string, fullName?: string) => {
    await authApi.requestRegistration({
      email,
      full_name: fullName,
      preferred_language: currentLanguage(),
    });
  },

  completeRegistration: async (
    token: string,
    password: string,
    fullName?: string,
  ) => {
    await authApi.completeRegistration({
      token,
      password,
      full_name: fullName,
      preferred_language: currentLanguage(),
    });

    // The backend returns no tokens here, so the person signs in themselves.
  },

  logout: async (reason?: SignOutReason) => {
    const leaving = get().user?.id;
    try {
      await authApi.logout(reason === "sessionEnded");
    } catch {
      // Ignore errors on logout
    }
    tokenStore.clear();
    queryClient.clear();
    forgetLostAnswers();
    // What this device remembers leaves with the identity: the next one must
    // not scan into the previous one's shelf or see the list of records it
    // opened.
    useScanStore.getState().clear();
    if (leaving) clearRecentItems(leaving);
    set({
      user: null,
      isAuthenticated: false,
      authUnavailable: false,
      signInAgainAt: null,
      signOutReason:
        reason === "sessionEnded"
          ? (get().signOutReason ?? reason)
          : (reason ?? get().signOutReason),
    });
  },

  saveFullName: async (fullName: string) => {
    const saved = await authApi.updateMe({ full_name: fullName });
    // Only the name is taken from the answer: it carries no permissions and
    // no organization name, and the gates on every screen read both.
    set((state) => ({
      user: state.user ? { ...state.user, full_name: saved.full_name } : null,
    }));
  },

  changePassword: async (currentPassword: string, newPassword: string) => {
    await authApi.updateMe({
      current_password: currentPassword,
      password: newPassword,
    });
    await get().logout("passwordChanged");
  },

  refreshUser: async () => {
    if (!get().isAuthenticated) return;
    try {
      const user = await authApi.getMe();
      set({ user });
    } catch {
      // Deliberately silent: see `AuthState.refreshUser`.
    }
  },

  checkAuth: async () => {
    if (_checkAuthPromise) return _checkAuthPromise;

    _checkAuthPromise = (async () => {
      // `authUnavailable` stays as it was while the ask runs, so the outage
      // screen keeps its retry button instead of giving way to the boot
      // spinner. Every exit below sets it from the answer it got.
      set({ isLoading: true });

      if (!tokenStore.get()) {
        try {
          const tokens = await authApi.refresh();
          if (!tokens) {
            // 204: there is no session to restore. The ordinary visitor, not
            // an outage.
            set({
              isLoading: false,
              isAuthenticated: false,
              authUnavailable: false,
            });
            return;
          }
          tokenStore.set(tokens.access_token);
        } catch (error) {
          set({
            isLoading: false,
            isAuthenticated: false,
            authUnavailable: !isServerRefusal(error),
            signInAgainAt: signInAgainUrl(error),
            // A browser with no session is answered 204 above; 401 is the
            // answer about one that existed and was revoked or ran out.
            ...(apiErrorStatus(error) === 401 && {
              signOutReason: "sessionEnded" as const,
            }),
          });
          return;
        }
      }

      try {
        const user = await authApi.getMe();

        // Awaited: the modules' translations are asked for right after
        // sign-in, in the language i18next has settled on by then.
        if (user.preferred_language) {
          await i18n.changeLanguage(user.preferred_language);
        }

        set({
          user,
          isAuthenticated: true,
          isLoading: false,
          authUnavailable: false,
        });
      } catch (error) {
        if (!isServerRefusal(error)) {
          // Keep the token: it may still be good, and the retry needs it.
          set({ isLoading: false, authUnavailable: true });
          return;
        }
        // The session ended without a logout: the same teardown. The refusal
        // is an answer, so the outage flag falls with it and the reader gets
        // the sign-in form.
        tokenStore.clear();
        useScanStore.getState().clear();
        const departed = get().user?.id;
        if (departed) clearRecentItems(departed);
        set({
          user: null,
          isAuthenticated: false,
          isLoading: false,
          authUnavailable: false,
          ...(apiErrorStatus(error) === 401 && {
            signOutReason: "sessionEnded" as const,
          }),
        });
      }
    })();

    try {
      return await _checkAuthPromise;
    } finally {
      _checkAuthPromise = null;
    }
  },
}));

// What the forms remember about where things were put belongs to one person in
// one organization. It is claimed here, where every sign-in passes, because
// clearing on the way out is not enough: a session can end with no user known
// to clear for (a demo reset that deleted the account). The organization's name
// is in the key because the user record carries no organization id and an
// account can change organization; a renamed one costs a remembered shelf.
useAuthStore.subscribe(({ user }) => {
  if (user) {
    useScanStore
      .getState()
      .claimFor(`${user.id}:${user.organization_name ?? ""}`);
  }
});
