import { useEffect } from "react";
import { useTranslation } from "react-i18next";

/**
 * Sets the document `lang` to the language on screen (i18next's resolved one, so
 * the English fallback is named when a catalog is missing), for screen readers
 * and browser translation. Both `App` and `PublicApp` call it.
 */
export function useDocumentLanguage(): void {
  const { i18n } = useTranslation();
  const onScreen = i18n.resolvedLanguage ?? i18n.language;
  useEffect(() => {
    document.documentElement.lang = onScreen?.substring(0, 2) ?? "en";
  }, [onScreen]);
}
