const KEY = "inventari-language-choice";

/**
 * Remembers a language the user picked while signed out: with no session there
 * is nowhere to save it, and signing in applies the account's
 * `preferred_language`. Separate from i18next's `i18nextLng` cache, which also
 * holds languages merely detected from the browser; only an explicit pick
 * belongs here.
 */
export function rememberLanguageChoice(language: string): void {
  try {
    localStorage.setItem(KEY, language);
  } catch {
    // Private mode or a full quota — the choice simply does not survive.
  }
}

/** Reads and clears the pending choice, if any. */
export function takeLanguageChoice(): string | null {
  try {
    const value = localStorage.getItem(KEY);
    if (value) localStorage.removeItem(KEY);
    return value;
  } catch {
    return null;
  }
}
