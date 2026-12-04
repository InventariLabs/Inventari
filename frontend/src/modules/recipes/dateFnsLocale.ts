import { enGB, enUS, pl, de, fr, es, ptBR, ru } from "date-fns/locale";
import type { Locale } from "date-fns";
import i18next from "i18next";
import { formatLocale } from "@/utils/formatters";

/**
 * The date-fns locale data of every interface language.
 *
 * It sits here rather than in `formatters.ts`: that file loads with the first
 * paint of every screen, and the locales are wanted only by the recipe screens
 * that write weekday and month names through date-fns (the meal planner and its
 * neighbours).
 */
const DATE_FNS_LOCALES: Record<string, Locale> = {
  en: enUS,
  pl,
  de,
  fr,
  es,
  ru,
  // The interface's Portuguese is Brazil's (`LANGUAGES` in i18n/languages.ts).
  pt: ptBR,
};

/**
 * The date-fns Locale matching the current i18n language, so weekday and
 * month names ("Fri 14 Aug") follow the interface language, and English its
 * region (`formatLocale`).
 * Falls back to enUS for unknown languages.
 */
export function dateFnsLocale(): Locale {
  const lang = (i18next.language || "en").split("-")[0];
  if (lang === "en") return formatLocale() === "en-US" ? enUS : enGB;
  return DATE_FNS_LOCALES[lang] ?? enUS;
}
