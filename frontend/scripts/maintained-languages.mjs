/**
 * The languages every change must carry in full, read from their one
 * declaration, `src/i18n/languages.ts`.
 *
 * Plain Node cannot import that module (it pulls a JSON file through the
 * bundler), so its text is read: one `{ code: "xx", … }` entry per language,
 * `community: true` marking those shipped below full coverage.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/** Every declared language as `{ code, community }`, in declaration order. */
export function declaredLanguages(declarationText) {
  const entries = [
    ...declarationText.matchAll(/\{\s*code:\s*"([a-z]{2,3})"[^}]*\}/g),
  ];
  return entries.map((entry) => ({
    code: entry[1],
    community: /community:\s*true/.test(entry[0]),
  }));
}

/** Every language the tree rooted at `root` (`frontend/`) declares. */
export function shippedLanguages(root) {
  const text = readFileSync(resolve(root, "src/i18n/languages.ts"), "utf-8");
  return declaredLanguages(text);
}

/** The maintained languages of the tree rooted at `root` (`frontend/`). */
export function maintainedLanguages(root) {
  const codes = shippedLanguages(root)
    .filter((language) => !language.community)
    .map((language) => language.code);
  if (!codes.includes("en")) {
    throw new Error(
      "maintained-languages: no English entry found in src/i18n/languages.ts",
    );
  }
  return codes;
}
