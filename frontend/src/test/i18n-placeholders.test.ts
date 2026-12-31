// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";

/**
 * i18next interpolates `{{token}}` only. A single-brace `{token}` in a
 * catalogue string is never substituted — it renders literally, and the
 * reader sees "Only units convertible into {unit} are offered." with the
 * braces on screen. This walks every catalogue so the next single-brace
 * placeholder fails here instead of on a page.
 */

const SRC = resolve(__dirname, "..");

// Not i18next placeholders but the document-numbering pattern's own syntax —
// the string teaches the reader what to type into the pattern field.
const ALLOWLIST: ReadonlyArray<{ file: RegExp; key: string }> = [
  { file: /warehouse[\\/]i18n[\\/]/, key: "profile.numberingFormatHint" },
];

const SINGLE_BRACE = /(?<!\{)\{[A-Za-z_][A-Za-z0-9_]*\}(?!\})/;

function* walkStrings(
  value: unknown,
  path: string[] = [],
): Generator<{ keyPath: string; text: string }> {
  if (typeof value === "string") {
    yield { keyPath: path.join("."), text: value };
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      yield* walkStrings(child, [...path, key]);
    }
  }
}

function catalogueFiles(): string[] {
  const files: string[] = [];
  const localesDir = resolve(SRC, "i18n/locales");
  for (const lang of readdirSync(localesDir)) {
    for (const file of readdirSync(resolve(localesDir, lang))) {
      if (file.endsWith(".json")) files.push(resolve(localesDir, lang, file));
    }
  }
  for (const moduleDir of readdirSync(resolve(SRC, "modules"))) {
    const i18nDir = resolve(SRC, "modules", moduleDir, "i18n");
    let entries: string[];
    try {
      entries = readdirSync(i18nDir);
    } catch {
      continue;
    }
    for (const file of entries) {
      if (file.endsWith(".json")) files.push(resolve(i18nDir, file));
    }
  }
  return files;
}

describe("i18n catalogues — placeholders", () => {
  it("interpolation placeholders are double-braced everywhere", () => {
    const offenders: string[] = [];
    for (const file of catalogueFiles()) {
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      for (const { keyPath, text } of walkStrings(parsed)) {
        if (!SINGLE_BRACE.test(text)) continue;
        const allowed = ALLOWLIST.some(
          ({ file: filePattern, key }) =>
            filePattern.test(file) && keyPath === key,
        );
        if (!allowed) {
          offenders.push(`${file} → ${keyPath}: ${text.slice(0, 80)}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

/**
 * The key paths an object in *text* names twice. `JSON.parse` keeps the last
 * of two equal keys without a word, so an edit to the first copy would be
 * silently ignored — the documents catalogues carried their whole `posted`
 * section twice in every language.
 */
function duplicateKeys(text: string): string[] {
  const found: string[] = [];
  // One frame per open object (its keys so far) or array (null).
  const stack: Array<{ keys: Set<string>; path: string } | null> = [];
  let expectKey = false;
  let lastKey = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      let end = i + 1;
      while (text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      const top = stack[stack.length - 1];
      if (top && expectKey) {
        const key = JSON.parse(text.slice(i, end + 1)) as string;
        const path = top.path ? `${top.path}.${key}` : key;
        if (top.keys.has(key)) found.push(path);
        top.keys.add(key);
        lastKey = path;
        expectKey = false;
      }
      i = end;
    } else if (ch === "{") {
      stack.push({ keys: new Set(), path: stack.length ? lastKey : "" });
      expectKey = true;
    } else if (ch === "[") {
      stack.push(null);
    } else if (ch === "}" || ch === "]") {
      stack.pop();
    } else if (ch === ",") {
      expectKey = stack[stack.length - 1] != null;
    }
  }
  return found;
}

describe("i18n catalogues — keys", () => {
  it("names no key twice in one object", () => {
    const offenders = catalogueFiles().flatMap((file) =>
      duplicateKeys(readFileSync(file, "utf8")).map((k) => `${file} → ${k}`),
    );
    expect(offenders).toEqual([]);
  });
});

/**
 * Placeholders are a contract between a catalogue and its English source: the
 * callers pass the variables English names, so a translation that invents
 * `{{location}}` or keeps `{{purpose}}` after English dropped it renders the
 * braces to the reader. This compares every catalogue's placeholders with the
 * English keys of the same namespace.
 */

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

function baseKey(keyPath: string): string {
  return keyPath.replace(PLURAL_SUFFIX, "");
}

function placeholdersIn(text: string): string[] {
  return [...text.matchAll(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g)].map(
    (match) => match[1],
  );
}

function languageOf(file: string): string {
  const parts = file.split(sep);
  const localesIndex = parts.lastIndexOf("locales");
  if (localesIndex !== -1) return parts[localesIndex + 1];
  const i18nIndex = parts.lastIndexOf("i18n");
  return parts[i18nIndex + 1].replace(/\.json$/, "");
}

function englishSibling(file: string): string | null {
  if (languageOf(file) === "en") return null;
  const parts = file.split(sep);
  const localesIndex = parts.lastIndexOf("locales");
  if (localesIndex !== -1) {
    const sibling = [...parts];
    sibling[localesIndex + 1] = "en";
    return sibling.join(sep);
  }
  const i18nIndex = parts.lastIndexOf("i18n");
  const sibling = [...parts];
  sibling[i18nIndex + 1] = "en.json";
  return sibling.join(sep);
}

interface EnglishKeyIndex {
  exact: Map<string, Set<string>>;
  families: Map<string, Set<string>>;
}

function buildEnglishIndex(file: string): EnglishKeyIndex {
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  const exact = new Map<string, Set<string>>();
  const families = new Map<string, Set<string>>();
  for (const { keyPath, text } of walkStrings(parsed)) {
    const placeholders = new Set(placeholdersIn(text));
    exact.set(keyPath, placeholders);
    const base = baseKey(keyPath);
    const family = families.get(base) ?? new Set<string>();
    for (const placeholder of placeholders) family.add(placeholder);
    families.set(base, family);
  }
  return { exact, families };
}

function expectedPlaceholders(
  index: EnglishKeyIndex,
  keyPath: string,
): Set<string> {
  if (PLURAL_SUFFIX.test(keyPath)) {
    return index.families.get(baseKey(keyPath)) ?? new Set();
  }
  const exact = index.exact.get(keyPath);
  if (exact !== undefined) return exact;
  // English carries only plural forms for this base (key_one/key_other).
  return index.families.get(keyPath) ?? new Set();
}

describe("i18n catalogues — placeholders match the English source", () => {
  it("no catalogue uses a placeholder the English key does not supply", () => {
    const offenders: string[] = [];
    for (const file of catalogueFiles()) {
      const englishFile = englishSibling(file);
      if (!englishFile) continue;
      const index = buildEnglishIndex(englishFile);
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      for (const { keyPath, text } of walkStrings(parsed)) {
        const expected = expectedPlaceholders(index, keyPath);
        const extra = [...new Set(placeholdersIn(text))].filter(
          (placeholder) => !expected.has(placeholder),
        );
        if (extra.length > 0) {
          offenders.push(`${file} → ${keyPath}: ${extra.join(", ")}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the Russian catalogue carries every placeholder English supplies", () => {
    const offenders: string[] = [];
    for (const file of catalogueFiles()) {
      if (languageOf(file) !== "ru") continue;
      const englishFile = englishSibling(file);
      if (!englishFile) continue;
      const index = buildEnglishIndex(englishFile);
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      for (const { keyPath, text } of walkStrings(parsed)) {
        const expected = expectedPlaceholders(index, keyPath);
        const used = new Set(placeholdersIn(text));
        const missing = [...expected].filter(
          (placeholder) => !used.has(placeholder),
        );
        if (missing.length > 0) {
          offenders.push(`${file} → ${keyPath}: ${missing.join(", ")}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("Russian _one plurals carry {{count}} where their siblings do", () => {
    // Russian uses _one for 21, 31 and 101 too, so an _one sentence with the
    // number written as "1" or "один" lies about the count.
    const offenders: string[] = [];
    for (const file of catalogueFiles()) {
      if (languageOf(file) !== "ru") continue;
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      const entries = [...walkStrings(parsed)];
      const byKey = new Map(
        entries.map(({ keyPath, text }) => [keyPath, text]),
      );
      for (const { keyPath, text } of entries) {
        if (!keyPath.endsWith("_one")) continue;
        const base = keyPath.slice(0, -4);
        const siblings = ["zero", "two", "few", "many", "other"]
          .map((suffix) => byKey.get(`${base}_${suffix}`))
          .filter((value): value is string => value !== undefined);
        if (
          siblings.some((value) => value.includes("{{count}}")) &&
          !text.includes("{{count}}")
        ) {
          offenders.push(`${file} → ${keyPath}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
