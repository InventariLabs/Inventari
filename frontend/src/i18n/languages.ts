import declaredCoverage from "../../scripts/translation-coverage.json";

/**
 * The one list of the languages the application ships: what the detector may
 * resolve, what the picker offers, what the API accepts. `Language`,
 * `SUPPORTED_LANGUAGES` and `LANGUAGE_NAMES` are derived from it, and the
 * parity gate holds it and the locales directory to each other. The recipe for
 * a new language is in CONTRIBUTING.md.
 */
export const LANGUAGES = [
  { code: "en", name: "EN", fullName: "English", flag: "🇬🇧" },
  { code: "pl", name: "PL", fullName: "Polski", flag: "🇵🇱" },
  { code: "de", name: "DE", fullName: "Deutsch", flag: "🇩🇪" },
  { code: "fr", name: "FR", fullName: "Français", flag: "🇫🇷" },
  { code: "es", name: "ES", fullName: "Español", flag: "🇪🇸" },
  { code: "pt", name: "PT", fullName: "Português (Brasil)", flag: "🇧🇷" },
  { code: "ru", name: "RU", fullName: "Русский", flag: "🇷🇺", community: true },
] as const satisfies readonly {
  code: string;
  name: string;
  fullName: string;
  flag: string;
  /** Ships below full coverage: no change has to translate it, and a key it
   *  has not got yet is read in English. Every other language is maintained:
   *  a change brings all of them and the gates require the full set. */
  community?: true;
}[];

export type Language = (typeof LANGUAGES)[number]["code"];

export const SUPPORTED_LANGUAGES: Language[] = LANGUAGES.map(
  (language) => language.code,
);

type LanguageEntry = (typeof LANGUAGES)[number];

/** Whether the language is a community translation (see `LANGUAGES`). */
export function isCommunityLanguage(language: string): boolean {
  return LANGUAGES.some(
    (entry: LanguageEntry) =>
      entry.code === language && "community" in entry && entry.community,
  );
}

/**
 * How much of the English interface a community language has, in percent, for
 * the menu; `null` for a maintained language, which is complete by rule. It is
 * the number the coverage gate holds the language to, so the menu cannot
 * promise more than the gate guards.
 */
export function communityCoverage(language: Language): number | null {
  if (!isCommunityLanguage(language)) return null;
  const declared = (
    declaredCoverage as Record<string, number | { percent: number }>
  )[language];
  return typeof declared === "object" ? Math.floor(declared.percent) : null;
}

export const LANGUAGE_NAMES: Record<Language, string> = Object.fromEntries(
  LANGUAGES.map((language) => [language.code, language.fullName]),
) as Record<Language, string>;

/**
 * The language the reader asked for, narrowed to one this application ships: a
 * bare code, else the base language of a regional tag (`en-GB`), else English.
 *
 * Here rather than in `config.ts` so that the test mock of that module can call
 * the real thing.
 */
export function resolveLang(raw: string | undefined): Language {
  if (!raw) return "en";
  if (SUPPORTED_LANGUAGES.includes(raw as Language)) return raw as Language;
  const prefix = raw.split("-")[0];
  const match = SUPPORTED_LANGUAGES.find((l) => prefix === l);
  return match ?? "en";
}
