/**
 * Stands in for `@/i18n/config` in the catalogue's build. The real one fetches
 * a language at a time, which in one file would mean every language of every
 * module; the shared controls read only the core's catalogs, in Polish.
 */
import i18n from "i18next";
import { initReactI18next } from "react-i18next";

const files = import.meta.glob<Record<string, unknown>>(
  "../src/i18n/locales/pl/*.json",
  { eager: true, import: "default" },
);
const pl = Object.fromEntries(
  Object.entries(files).map(([path, catalog]) => [
    path.slice(path.lastIndexOf("/") + 1, -".json".length),
    catalog,
  ]),
);

void i18n.use(initReactI18next).init({
  lng: "pl",
  resources: { pl },
  defaultNS: "common",
  initAsync: false,
  returnEmptyString: true,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

export default i18n;
