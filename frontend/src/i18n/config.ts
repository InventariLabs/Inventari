import i18n, { type BackendModule, type ReadCallback } from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";

import { SUPPORTED_LANGUAGES, type Language, resolveLang } from "./languages";

/**
 * The translations, one language at a time.
 *
 * These are loaded one language at a time, not as fifty static imports plus an
 * eager glob over every module's bundle: that would put all six languages of
 * all of it in the entry chunk, downloaded by everyone including a visitor with
 * no account. Measured: 1.3 MB of raw JSON
 * of which a reader uses a fifth, and the module half is the larger one
 * (920 kB against the core's 386 kB), which the report that opened this did
 * not know.
 *
 * A glob without `eager` gives one dynamic import per file, so the bundler
 * emits them as chunks of their own and the browser fetches the language it
 * needs. Which one that is, is known before the first render — it comes from
 * localStorage or the browser — so nothing flashes in English on the way.
 *
 * `initI18n` fetches the core's namespaces alone, which is all a page reached
 * without an account reads. A module's namespace is fetched by
 * {@link loadModuleCatalogs}, awaited before anything of the module is drawn:
 * the signed-in application asks for the modules switched on. A key of any
 * other module fetches that module's catalog when a screen reads it.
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
 * `${language}/${namespace}` → the import that fetches it.
 *
 * A module's namespace is the module's own name: `t("equipment:...")` reaches
 * the file under `modules/equipment/i18n/`.
 */
const LOADERS: Record<string, Loader> = {};
const CORE_NAMESPACES = new Set<string>();
const MODULE_NAMESPACES = new Set<string>();
/** What a language without a file for a namespace has in it. */
const NO_CATALOG: Loader = () => Promise.resolve({});

for (const [path, load] of Object.entries(coreLocales)) {
  const match = path.match(/locales\/(\w+)\/(\w+)\.json$/);
  if (!match) continue;
  const [, lang, ns] = match;
  LOADERS[`${lang}/${ns}`] = load;
  CORE_NAMESPACES.add(ns);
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
 * The namespaces this backend can serve a catalog for — the core locale
 * files and the module i18n directories.
 *
 * A catalog only lands for one of these, so they are exactly the namespaces
 * {@link onCatalogLoaded} can announce and the registry can re-apply the
 * standing overrides for. The i18n overrides gate reads this set to tell a
 * namespace the ordering guarantee reaches from one it does not.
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
 * Called after i18next has merged a catalog, synchronously with the backend
 * handing it over.
 *
 * The module registry subscribes to keep its pristine snapshots and standing
 * overrides in step with a catalog that lands late. The subscription lives on
 * this side of the arrow because `config.ts` is reachable from the anonymous
 * attestation tree (`mutationFactory` imports it) and that tree must not reach
 * the registry — `check:public-bundle` enforces it.
 */
export function onCatalogLoaded(listener: CatalogListener): () => void {
  catalogListeners.add(listener);
  return () => {
    catalogListeners.delete(listener);
  };
}

/**
 * Fetches a bundle when i18next asks for one.
 *
 * A plugin rather than a `loadLanguage()` helper on purpose: four places
 * change the language — the selector, and three in the auth store — and a
 * helper is only as good as the call site that remembers to await it. i18next
 * asks for what it is missing, so every one of them works without knowing
 * this exists.
 */
const dynamicBundles: BackendModule = {
  type: "backend",
  init: () => {},
  read(language: string, namespace: string, callback: ReadCallback) {
    // A namespace a language has no file for is not an error: the module may
    // ship four translations, and English behind it answers the fifth. It
    // lands like any other, empty, so the listeners hear of it too.
    const load = LOADERS[`${language}/${namespace}`] ?? NO_CATALOG;
    load().then(
      (catalog) => {
        // `callback` hands the bundle to i18next synchronously, so by the
        // time it returns the catalog is in the store and the listeners see
        // the same state i18next does.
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
 * English is the fallback, but it does not travel with the reader's language.
 *
 * Every maintained language ships at full key parity, so on a released build
 * the fallback has nothing to supply: preloading it would put a second
 * catalogue of about 150 KiB in front of the first render of every reader who
 * does not read English. Instead the fallback is empty until a key actually
 * misses — a community-language gap, or a module that ships English alone.
 * The missed key renders as itself for that frame, then the interface
 * re-renders once English has landed.
 */
let englishNeeded = false;
let englishLoad: Promise<void> | null = null;

function loadEnglish(): Promise<void> {
  if (!englishLoad) {
    englishNeeded = true;
    englishLoad = i18n.loadLanguages("en").then(
      () => {
        // The frame that missed was rendered before English arrived; the
        // screens ask i18next again now that it is in the store.
        i18n.emit("languageChanged", i18n.language);
      },
      () => {
        // English did not arrive either; `catalogArrived` reports it and the
        // boot screen offers the reload.
      },
    );
  }
  return englishLoad;
}

const fetchedOnMiss = new Set<string>();

/**
 * Fetch the catalog of a module a screen has just read a key of, then redraw.
 *
 * The signed-in application holds the catalogs of the modules switched on, and
 * some screens speak of the others: the audit log names what a module did
 * while it was on, the AI settings list every module's purposes. Until the
 * catalog lands the key renders as its caller's `defaultValue`, or as itself.
 * Asked for once: a redraw reads the key again, and a catalog that did not
 * arrive must not be asked for in a loop.
 */
function loadOnMiss(namespace: string): void {
  if (fetchedOnMiss.has(namespace)) return;
  fetchedOnMiss.add(namespace);
  void loadModuleCatalogs([namespace]).then(() => {
    i18n.emit("languageChanged", i18n.language);
  });
}

/**
 * Start i18next with the reader's language, and English behind it.
 *
 * Awaited in `main.tsx` before the first render: a `t()` call against a
 * language that has not arrived renders the key itself, and a screen of raw
 * keys is worse than a moment of nothing.
 */
export async function initI18n(): Promise<typeof i18n> {
  const lang = detectLanguage();

  await i18n
    .use(dynamicBundles)
    .use(LanguageDetector)
    .use(initReactI18next)
    .init({
      lng: lang,
      // Read when a key is looked up: until one misses, the hierarchy has no
      // English in it, so neither `init` nor a language change fetches it.
      fallbackLng: () => (englishNeeded ? ["en"] : []),
      // A catalog may leave a label empty on purpose — the kind of a putaway
      // rule on a product — and empty is then the translation. Read as missing,
      // it renders the key.
      returnEmptyString: true,
      defaultNS: "common",
      ns: [...CORE_NAMESPACES],
      // Every module's catalog is a request of its own, asked for together.
      // At i18next's default of ten at a time an organization with every
      // module on would wait three round trips for them.
      maxParallelReads: CORE_NAMESPACES.size + MODULE_NAMESPACES.size,
      // A missing key asks for English, once, instead of having it carried
      // beside every language. `current` names the language that missed, so
      // the handler never asks for English when English is the miss.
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
          MODULE_NAMESPACES.has(namespace) &&
          !i18n.hasResourceBundle(i18n.language, namespace)
        ) {
          loadOnMiss(namespace);
          return;
        }
        // A caller that passed `defaultValue` has already chosen what the
        // reader sees (a custom unit keeps its symbol, an unknown category its
        // name). That is not a gap for English.
        if (options?.defaultValue !== undefined) return;
        if (!languages.includes("en")) void loadEnglish();
      },
      // The screens read their namespaces synchronously; those of the modules
      // switched on are in memory by the time the first one mounts (see
      // `loadModuleCatalogs`).
      react: { useSuspense: false },

      interpolation: {
        escapeValue: false,
      },

      // A t() call landing on a namespace node renders i18next's own error text
      // straight into the UI — `t("items:empty")` on the add-product gate printed
      // "key 'empty (pl)' returned an object instead of string", which on a phone
      // was the only text on the screen. Nothing failed, because rendering that
      // sentence is i18next's documented behaviour. In development and in tests
      // it now throws, so the mistake shows up where it is cheap; in production
      // it renders nothing rather than a line about the library.
      returnedObjectHandler: (key: string) => {
        if (import.meta.env.DEV) {
          throw new Error(
            `i18n: translation function resolved "${key}" to an object — point it at a leaf key`,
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

  // A reader whose own catalogue did not arrive gets English behind it: that
  // is the one case where waiting for the fallback is worth the wait, because
  // the alternative is the boot screen. The ordinary start does not come here
  // and fetches only the reader's language.
  if (lang !== "en" && !i18n.hasResourceBundle(lang, "common")) {
    await loadEnglish();
  }

  window.inventariI18n = i18n;
  return i18n;
}

/**
 * Fetch the named modules' catalogs, on top of the core's. A name without one
 * (`core`, `settings`) is passed over.
 *
 * The signed-in application awaits this for the modules switched on before it
 * draws them, and a page without an account that draws a module's screen awaits
 * it for that module. i18next remembers what was asked for, so a later change
 * of language fetches these too.
 *
 * False means a screen would speak in keys: a catalog arrived neither in the
 * reader's language nor in English.
 */
export async function loadModuleCatalogs(
  modules: readonly string[],
): Promise<boolean> {
  const wanted = modules.filter((name) => MODULE_NAMESPACES.has(name));
  await i18n.loadNamespaces(wanted);
  const arrived = (language: string) =>
    wanted.every((ns) => i18n.hasResourceBundle(language, ns));
  if (arrived(i18n.language)) return true;
  await loadEnglish();
  return arrived("en");
}

/**
 * Whether the reader has a catalog to read: their own language, or English
 * behind it.
 *
 * Read once `initI18n` has settled. False means the chunks did not arrive — a
 * dropped connection, most often — and a browser keeps a failed `import()`
 * failed for the life of the page, so only a reload can fetch them again.
 * `common` stands for the whole core: its namespaces ship in one chunk per
 * language, and every language has `common`.
 */
export function catalogArrived(): boolean {
  return (
    i18n.hasResourceBundle(i18n.language, "common") ||
    i18n.hasResourceBundle("en", "common")
  );
}

export default i18n;
