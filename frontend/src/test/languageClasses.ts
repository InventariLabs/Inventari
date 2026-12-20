import {
  LANGUAGES,
  SUPPORTED_LANGUAGES,
  isCommunityLanguage,
  type Language,
} from "@/i18n/languages";

/** A language whose entry in `LANGUAGES` carries `community: true`. */
type CommunityLanguage = Extract<
  (typeof LANGUAGES)[number],
  { community: true }
>["code"];

/** A language every change must carry in full. A table a test keeps for the
 *  maintained languages only is keyed by this, so a community language does
 *  not have to appear in it. */
export type MaintainedLanguage = Exclude<Language, CommunityLanguage>;

/** The languages every change must carry in full — what the gates require. */
export const MAINTAINED_LANGUAGES: MaintainedLanguage[] =
  SUPPORTED_LANGUAGES.filter(
    (language): language is MaintainedLanguage =>
      !isCommunityLanguage(language),
  );

/** The languages that may ship below full coverage. */
export const COMMUNITY_LANGUAGES: Language[] =
  SUPPORTED_LANGUAGES.filter(isCommunityLanguage);
