import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { authApi } from "@/lib/api/auth";
import { useAuthStore } from "@/store/authStore";
import { rememberLanguageChoice } from "@/i18n/languageChoice";
import { resolveLang, type Language } from "@/i18n/languages";
import { logger } from "@/utils/logger";

/**
 * The interface language as one setting for the header selector and profile
 * screen: saved to the account with a session, else held for the next sign-in.
 */
export function useLanguagePreference(): {
  language: Language;
  changeLanguage: (next: Language) => Promise<void>;
} {
  const { i18n } = useTranslation();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const language = resolveLang((i18n.language || "en").substring(0, 2));

  const changeLanguage = useCallback(
    async (next: Language) => {
      i18n.changeLanguage(next);
      if (!isAuthenticated) {
        // Signed out, the account call would only 401; hold the choice for
        // sign-in.
        rememberLanguageChoice(next);
        return;
      }
      try {
        await authApi.updateLanguage(next);
      } catch (error) {
        // The save failed: hold the choice so the next sign-in adopts it
        // instead of replacing it with the account's stored preference.
        rememberLanguageChoice(next);
        logger.error("Failed to save language preference:", error);
      }
    },
    [i18n, isAuthenticated],
  );

  return { language, changeLanguage };
}
