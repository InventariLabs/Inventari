import i18n, { type BackendModule, type ReadCallback } from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";

import { FIRST_PAINT_NAMESPACES } from "./firstPaintNamespaces";
import { SUPPORTED_LANGUAGES, type Language, resolveLang } from "./languages";

/**
 * The translations, one language at a time. A glob without `eager` gives one
 * dynamic import per file, so a reader downloads the language they read; an
 * eager one would put every language of every module in the entry chunk. The
 * language is known before the first render (localStorage or the browser), so
 * nothing flashes in English on the way.
 *
 * `initI18n` fetches {@link FIRST_PAINT_NAMESPACES}, which is all a page without
 * an account reads. {@link loadAppCatalogs} fetches the rest of the core's and
 * {@link loadModuleCatalogs} the modules'; both are awaited before what reads
 * them is drawn. A key of a module that is switched off fetches that module's
 * catalog when a screen reads it.
 */
type Bundle = Record<string, unknown>;
type Loader = () => Promise<Bundle>;

// The default export alone: asked for the whole module, the bundler also
// emits an export for every top-level key of every file.
const coreLocales = import.meta.glob<Bundle>("./locales/*/*.json", {
  import: "default",
});

const moduleLocales = import.meta.glob<Bundle>("../modules/*/i18n/*.json", {
  import: "default",
});

/**
 * `${language}/${namespace}` → the import that fetches it. A module's
 * namespace is the module's own name.
 */
const LOADERS: Record<string, Loader> = {};
const CORE_NAMESPACES = new Set<string>();
/** The core's namespaces that wait for {@link loadAppCatalogs}. */
const APP_NAMESPACES = new Set<string>();
const MODULE_NAMESPACES = new Set<string>();
/** What a language without a file for a namespace has in it. */
const NO_CATALOG: Loader = () => Promise.resolve({});

for (const [path, load] of Object.entries(coreLocales)) {
  const match = path.match(/locales\/(\w+)\/(\w+)\.json$/);
  if (!match) continue;
  const [, lang, ns] = match;
  LOADERS[`${lang}/${ns}`] = load;
  CORE_NAMESPACES.add(ns);
  if (!(FIRST_PAINT_NAMESPACES as readonly string[]).includes(ns)) {
    APP_NAMESPACES.add(ns);
  }
}

for (const [path, load] of Object.entries(moduleLocales)) {
  const match = path.match(/modules\/([^/]+)\/i18n\/(\w+)\.json$/);
  if (!match) continue;
  const [, ns, lang] = match;
  if (!SUPPORTED_LANGUAGES.includes(lang as Language)) continue;
  LOADERS[`${lang}/${ns}`] = load;
  MODULE_NAMESPACES.add(ns);
}

/**
 * The namespaces that can have a catalog, and so the ones
 * {@link onCatalogLoaded} can announce and the registry can re-apply standing
 * overrides for. The i18n overrides gate reads this set.
 */
export function servedNamespaces(): Set<string> {
  return new Set([...CORE_NAMESPACES, ...MODULE_NAMESPACES]);
}

/** A catalog that has just been merged into the i18next store. */
export type CatalogListener = (
  language: string,
  namespace: string,
  catalog: Record<string, unknown>,
) => void;

const catalogListeners = new Set<CatalogListener>();

/**
 * Called synchronously once i18next has merged a catalog. The module registry
 * subscribes, to keep its pristine snapshots and standing overrides in step
 * with a catalog that lands late.
 *
 * A subscription, because this file must not import the registry: the pages
 * without an account reach it through `mutationFactory`, and
 * `check:public-bundle` keeps the registry out of their bundle.
 */
export function onCatalogLoaded(listener: CatalogListener): () => void {
  catalogListeners.add(listener);
  return () => {
    catalogListeners.delete(listener);
  };
}

/**
 * Fetches a catalog when i18next asks for one. A plugin rather than a
 * `loadLanguage()` helper, so no place that changes the language has to
 * remember to await one.
 */
const dynamicBundles: BackendModule = {
  type: "backend",
  init: () => {},
  read(language: string, namespace: string, callback: ReadCallback) {
    // A language without a file for a namespace is not an error: English
    // answers for it. It lands empty, so the listeners hear of it too.
    const load = LOADERS[`${language}/${namespace}`] ?? NO_CATALOG;
    load().then(
      (catalog) => {
        // `callback` merges the bundle synchronously, so the listeners see
        // the same store i18next does.
        callback(null, catalog as never);
        catalogListeners.forEach((listener) => {
          listener(language, namespace, catalog);
        });
      },
      (error) => callback(error as Error, false),
    );
  },
};

declare global {
  interface Window {
    /** The running instance, for the browser tests: they read one open
     *  screen in several languages without reloading it. */
    inventariI18n?: typeof i18n;
  }
}

/** Which language this reader will get, decided before anything is fetched. */
function detectLanguage(): Language {
  try {
    const stored = window.localStorage?.getItem("i18nextLng");
    if (stored) return resolveLang(stored);
  } catch {
    // A browser refusing storage is not a reason to fail to start.
  }
  return resolveLang(window.navigator?.language);
}

/**
 * English is the fallback, but it is not fetched beside the reader's language.
 *
 * A maintained language has every key, so preloading English would put about
 * 150 KiB in front of the first render for nothing. It is fetched when a key
 * misses (a community language's gap, a module that ships English alone): the
 * key renders as itself until English lands and the interface re-renders.
 */
let englishNeeded = false;
let englishLoad: Promise<void> | null = null;

function loadEnglish(): Promise<void> {
  if (!englishLoad) {
    englishNeeded = true;
    englishLoad = i18n.loadLanguages("en").then(
      () => {
        // The frame that missed was rendered without English: make the
        // screens ask again.
        i18n.emit("languageChanged", i18n.language);
      },
      () => {
        // `catalogArrived` reports it, and the boot screen offers the reload.
      },
    );
  }
  return englishLoad;
}

const fetchedOnMiss = new Set<string>();

/**
 * Fetch the catalog a screen has just read a key of, then redraw.
 *
 * Only the catalogs of the modules switched on are held, and some screens
 * speak of the others: the audit log, the AI settings. A core namespace past
 * the first paint misses only where nothing awaited it, as on a public page
 * that uses the application's words. Asked for once: the
 * redraw reads the key again, and a catalog that did not arrive must not be
 * asked for in a loop.
 */
function loadOnMiss(namespace: string): void {
  if (fetchedOnMiss.has(namespace)) return;
  fetchedOnMiss.add(namespace);
  void loadCatalogs([namespace]).then(() => {
    i18n.emit("languageChanged", i18n.language);
  });
}

/**
 * Start i18next with the reader's language. Awaited in `main.tsx` before the
 * first render: `t()` against a language that has not arrived renders raw keys.
 */
export async function initI18n(): Promise<typeof i18n> {
  const lang = detectLanguage();

  await i18n
    .use(dynamicBundles)
    .use(LanguageDetector)
    .use(initReactI18next)
    .init({
      lng: lang,
      // Read when a key is looked up: until one misses there is no English in
      // the hierarchy, so neither `init` nor a language change fetches it.
      fallbackLng: () => (englishNeeded ? ["en"] : []),
      // A catalog may leave a label empty on purpose, and empty is then the
      // translation. Read as missing, it would render the key.
      returnEmptyString: true,
      defaultNS: "common",
      ns: [...FIRST_PAINT_NAMESPACES],
      // Every module's catalog is a request of its own. At i18next's default
      // of ten at a time an organization with every module on would wait three
      // round trips for them.
      maxParallelReads: CORE_NAMESPACES.size + MODULE_NAMESPACES.size,
      // A missing key asks for English, once. `current` names the language
      // that missed, so the handler never asks for English when English is it.
      saveMissing: true,
      saveMissingTo: "current",
      missingKeyHandler: (
        languages,
        namespace,
        key,
        _fallbackValue,
        _updateMissing,
        options,
      ) => {
        // An empty key asks for no text at all: a module page without a
        // subtitle renders one.
        if (!key) return;
        if (
          (MODULE_NAMESPACES.has(namespace) || APP_NAMESPACES.has(namespace)) &&
          !i18n.hasResourceBundle(i18n.language, namespace)
        ) {
          loadOnMiss(namespace);
          return;
        }
        // A caller that passed `defaultValue` has already chosen what the
        // reader sees (a custom unit keeps its symbol): no gap for English.
        if (options?.defaultValue !== undefined) return;
        if (!languages.includes("en")) void loadEnglish();
      },
      // Screens read their namespaces synchronously; `loadModuleCatalogs` has
      // put the switched-on modules' in memory before the first one mounts.
      react: { useSuspense: false },

      interpolation: {
        escapeValue: false,
      },

      // `t()` on a namespace node renders i18next's own error sentence into
      // the UI and fails nothing. In development and in tests it throws; in
      // production it renders nothing.
      returnedObjectHandler: (key: string) => {
        if (import.meta.env.DEV) {
          throw new Error(
            `i18n: t("${key}") resolved to an object — point it at a leaf key`,
          );
        }
        return "";
      },

      detection: {
        order: ["localStorage", "navigator"],
        caches: ["localStorage"],
        lookupLocalStorage: "i18nextLng",
      },
    });

  // The reader's own catalogue did not arrive. Only here is English worth
  // waiting for: the alternative is the boot screen.
  if (lang !== "en" && !i18n.hasResourceBundle(lang, "common")) {
    await loadEnglish();
  }

  window.inventariI18n = i18n;
  return i18n;
}

async function loadCatalogs(namespaces: string[]): Promise<boolean> {
  await i18n.loadNamespaces(namespaces);
  const arrived = (language: string) =>
    namespaces.every((ns) => i18n.hasResourceBundle(language, ns));
  if (arrived(i18n.language)) return true;
  await loadEnglish();
  return arrived("en");
}

/**
 * Fetch the named modules' catalogs, on top of the core's. A name without one
 * (`core`, `settings`) is passed over.
 *
 * Awaited before a module's screen is drawn, signed in or not. i18next
 * remembers what was asked for, so a later change of language fetches these
 * too. False means a catalog arrived neither in the reader's language nor in
 * English, and a screen would speak in keys.
 */
export function loadModuleCatalogs(
  modules: readonly string[],
): Promise<boolean> {
  return loadCatalogs(modules.filter((name) => MODULE_NAMESPACES.has(name)));
}

/**
 * Fetch the core's catalogs that the first paint left out. Awaited before the
 * signed-in application is drawn; false as for {@link loadModuleCatalogs}.
 */
export function loadAppCatalogs(): Promise<boolean> {
  return loadCatalogs([...APP_NAMESPACES]);
}

/**
 * Whether the reader has a catalog to read: their own language, or English
 * behind it. Read once `initI18n` has settled.
 *
 * False means the chunks did not arrive, and a browser keeps a failed
 * `import()` failed for the life of the page, so only a reload can fetch them
 * again. `common` stands for the first paint: its namespaces ship in one chunk
 * per language, and every language has `common`.
 */
export function catalogArrived(): boolean {
  return (
    i18n.hasResourceBundle(i18n.language, "common") ||
    i18n.hasResourceBundle("en", "common")
  );
}

export default i18n;
