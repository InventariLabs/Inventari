#!/usr/bin/env node
/**
 * check-e2e-catalog-text.mjs
 *
 * No local gate runs the browser suite, so a renamed catalog string leaves a
 * spec waiting for text nothing renders. Names every spec line spelling a value
 * the branch removed or changed: English in all specs and helpers, Polish in
 * `polish-ui.spec.ts`.
 *
 * Only string, template and regex literals are read. A value with `{{…}}` or
 * markup is searched by its longest literal fragment, case-insensitive, at word
 * boundaries. A literal of two or more words spelling part of a removed text,
 * and of none still held, is reported too; a quoted one must match the
 * catalog's letter case.
 *
 * Not reported:
 *  - a count's noun ("{{count}} run") with no number before it in the spec,
 *  - a text some catalog of that language still holds (so neither does a change
 *    of letter case or interpolation names),
 *  - a literal spelling a longer text the catalogs do hold,
 *  - a word inside an address or selector, or a lone lowercase quoted word the
 *    catalog capitalised (`kind: "items"`),
 *  - that lowercase word in a quoted sentence no locator or text assertion asks
 *    for (`"no page errors"`),
 *  - test or step titles and `Error` messages.
 *
 * Runs on the host (needs git). Range: the merge base of `--base` (default
 * `origin/dev`) and HEAD, to the working tree.
 *
 *   node frontend/scripts/check-e2e-catalog-text.mjs [--base <ref>]
 *
 * Exit 1 on a finding, 2 when the base cannot be read — never a silent pass.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { blankComments } from "./source-text.mjs";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/

/** The one spec rendered in Polish (the `pl-PL` project's `testMatch`). */
const POLISH_SPEC = /polish-ui\.spec\.ts$/;

const LANGUAGES = {
  en: (spec) => !POLISH_SPEC.test(spec),
  pl: (spec) => POLISH_SPEC.test(spec),
};

/** `en` / `pl` for a catalog path relative to `frontend/`, otherwise null. */
function catalogLanguage(path) {
  const match = path.match(
    /^src\/(?:i18n\/locales\/(en|pl)\/[^/]+|modules\/[^/]+\/i18n\/(en|pl))\.json$/,
  );
  return match ? (match[1] ?? match[2]) : null;
}

function flatten(node, prefix = "", out = new Map()) {
  for (const [key, value] of Object.entries(node)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else if (value && typeof value === "object") flatten(value, path, out);
  }
  return out;
}

/** What the screen does not show literally: variables, nesting, tags, breaks. */
const NOT_LITERAL = /\{\{[^}]*\}\}|\$t\([^)]*\)|<\/?\w+\s*\/?>|\n/;

const parts = (value) => value.split(NOT_LITERAL).map((part) => part.trim());

/** A value with its variable names taken out, for "does this text still exist". */
const shape = (value) => parts(value).join("\u0000").toLowerCase();

/** True when the screen showed this single word only right after a variable. */
const countedNoun = (old, fragment) =>
  !/\s/.test(fragment) &&
  new RegExp(
    `\\{\\{[^}]*\\}\\}\\s*${fragment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`,
    "u",
  ).test(old);

/**
 * What may precede a count's noun: a digit, `\d+` or a `${…}` (blanked), then
 * only spaces.
 */
const AFTER_A_NUMBER = /(?:^\s+|[\d)\]}]|\\d[+*?]?)\s*$/;

const longestFragment = (value) =>
  parts(value).reduce(
    (best, part) => (part.length > best.length ? part : best),
    "",
  );

function textPattern(fragment) {
  const escaped = fragment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // What may not touch the text: more of the same word, and the punctuation
  // that makes it part of an address, a selector or a key.
  const word = "\\p{L}\\p{N}_\\-";
  const before = /^[\p{L}\p{N}]/u.test(fragment) ? `(?<![${word}/.#@=&?])` : "";
  const after = /[\p{L}\p{N}]$/u.test(fragment)
    ? `(?![${word}/=@]|\\.[\\p{L}\\p{N}])`
    : "";
  return new RegExp(`${before}${escaped}${after}`, "iu");
}

/** A literal handed to one of these names a test or a failure, not the screen. */
const NOT_A_SELECTOR = /(?<![\w.])(?:test(?:\.\w+)*|new\s+Error)\s*\(\s*$/;

/** What asks the screen for the literal after it. */
const ASKS_THE_SCREEN =
  /(?:\b(?:getBy\w+|locator|to(?:Have|Contain)\w+)\s*\(|\b(?:name|hasText|hasNotText)\s*:)\s*$/;

/** A template's `${...}` is code; a literal inside it is read on its own. */
const HOLE = /\$\{(?:[^{}]|\{[^{}]*\})*\}/g;

/** Every literal of one spec that can select by text, without its delimiters. */
export function literals(source) {
  const spans = [];
  const code = blankComments(source, (start, end) => spans.push([start, end]));
  return spans
    .filter(
      ([start]) =>
        !NOT_A_SELECTOR.test(code.slice(Math.max(0, start - 100), start)),
    )
    .map(([start, end]) => {
      const closing =
        source[start] === "/" ? source.lastIndexOf("/", end - 1) : end - 1;
      let text = source.slice(start + 1, closing);
      if (source[start] === "`")
        text = text.replace(HOLE, (hole) => hole.replace(/[^\n]/g, " "));
      return {
        line: source.slice(0, start).split("\n").length,
        quoted: source[start] !== "/",
        asked: ASKS_THE_SCREEN.test(
          code.slice(Math.max(0, start - 100), start),
        ),
        text,
      };
    });
}

/** Unescapes spec literals; `\b` and `\n` become spaces between words. */
export const unescaped = (text) =>
  text.replace(/\\[bnrt]/g, " ").replace(/\\(?=[^A-Za-z0-9])/g, "");

/**
 * The spec lines that spell a text the catalogs no longer hold.
 *
 * @param before  changed catalogs as they were, `{ path: json }`
 * @param after   every catalog now, `{ path: json }`
 * @param specs   `{ path: source }` of the E2E tree
 */
export function findStaleText({ before, after, specs }) {
  const shapes = { en: new Set(), pl: new Set() };
  const fragments = { en: new Set(), pl: new Set() };
  const now = new Map();
  for (const [path, json] of Object.entries(after)) {
    const language = catalogLanguage(path);
    const values = flatten(json);
    now.set(path, values);
    for (const value of values.values()) {
      shapes[language].add(shape(value));
      for (const part of parts(value))
        fragments[language].add(part.toLowerCase());
    }
  }

  const gone = [];
  for (const [path, json] of Object.entries(before)) {
    const language = catalogLanguage(path);
    for (const [key, old] of flatten(json)) {
      const next = now.get(path)?.get(key);
      const fragment = longestFragment(old);
      if (next === old || !/\p{L}{2}/u.test(fragment)) continue;
      if ([old, fragment].some((text) => shapes[language].has(shape(text))))
        continue;
      const lower = fragment.toLowerCase();
      const pattern = textPattern(fragment);
      const written = parts(old);
      const entry = { language, path, key, old, next, written };
      const counted = countedNoun(old, fragment);
      gone.push({ ...entry, fragment, lower, pattern, counted });
    }
  }

  const findings = new Map();
  if (gone.length === 0) return [];
  const held = { en: [...fragments.en], pl: [...fragments.pl] };
  const report = (spec, line, { old, next, path, key }) => {
    const id = `${spec}:${line}:${old}`;
    if (!findings.has(id))
      findings.set(id, { spec, line, old, next, path, key });
  };
  for (const [spec, source] of Object.entries(specs)) {
    const wanted = gone.filter(({ language }) => LANGUAGES[language](spec));
    for (const literal of literals(source)) {
      const text = unescaped(literal.text);
      const lowered = text.toLowerCase();
      // A regex's anchors are not part of the text it asks for.
      const said = lowered.replace(/^\^|\$$/g, "").trim();
      // Here the word of a one-word label in lowercase is a word like any other.
      const prose = literal.quoted && (!/\s/.test(text) || !literal.asked);
      for (const gap of wanted) {
        const { language, fragment, lower, pattern } = gap;
        // The cheap test first: a rewording sweep removes hundreds of texts.
        if (!lowered.includes(lower)) continue;
        const match = pattern.exec(text);
        if (!match) continue;
        const [found] = match;
        if (
          prose &&
          !/\s/.test(fragment) &&
          found !== fragment &&
          found === lower
        )
          continue;
        if (gap.counted && !AFTER_A_NUMBER.test(text.slice(0, match.index)))
          continue;
        const stillShown = held[language].some(
          (part) =>
            part !== lower &&
            part.includes(lower) &&
            (said.includes(part) || (said !== lower && part.includes(said))),
        );
        if (stillShown) continue;
        const above = text.slice(0, match.index).split("\n").length - 1;
        report(spec, literal.line + above, gap);
      }
      // The other way round: the literal asks for a phrase of a longer text.
      if (said.split(/\s+/).filter((word) => /\p{L}/u.test(word)).length < 2)
        continue;
      const spelled = text.replace(/^\^|\$$/g, "").trim();
      const phrase = textPattern(spelled);
      const quoted = wanted.find(
        (gap) =>
          gap.written.some(
            (part) =>
              phrase.test(part) && (!literal.quoted || part.includes(spelled)),
          ) && !held[gap.language].some((part) => part.includes(said)),
      );
      if (quoted) report(spec, literal.line, quoted);
    }
  }
  return [...findings.values()].sort(
    (a, b) => a.spec.localeCompare(b.spec) || a.line - b.line,
  );
}

function walk(dir, out = []) {
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

function currentCatalogs() {
  const paths = [
    ...walk("src/i18n/locales"),
    ...walk("src/modules").filter((path) => path.includes("/i18n/")),
  ];
  return Object.fromEntries(
    paths
      .filter(catalogLanguage)
      .map((path) => [
        path,
        JSON.parse(readFileSync(join(ROOT, path), "utf8")),
      ]),
  );
}

function git(...args) {
  return execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Findings since the merge base with `base`; throws when git cannot read it. */
export function staleTextSince(base) {
  const from = git("merge-base", base, "HEAD").trim();
  // Files that existed at the base: an added catalog has no old text.
  const changed = git(
    "diff",
    "--name-only",
    "--no-renames",
    "--relative",
    "--diff-filter=MDT",
    from,
    "--",
    "src",
  )
    .split("\n")
    .filter(catalogLanguage);
  const before = Object.fromEntries(
    changed.map((path) => [path, JSON.parse(git("show", `${from}:./${path}`))]),
  );
  const specs = Object.fromEntries(
    walk("tests/e2e")
      .filter((path) => path.endsWith(".ts"))
      .map((path) => [path, readFileSync(join(ROOT, path), "utf8")]),
  );
  return findStaleText({ before, after: currentCatalogs(), specs });
}

/** The exit code of one run. */
function main(argv) {
  const flag = argv.indexOf("--base");
  const base = flag === -1 ? "origin/dev" : argv[flag + 1];
  let findings;
  try {
    findings = staleTextSince(base);
  } catch (error) {
    console.error(
      `e2e catalog text: cannot read the changes since ${base}: ${error.stderr?.trim() || error.message}\nFetch it, or name another base with --base <ref>.`,
    );
    return 2;
  }

  if (findings.length === 0) {
    console.log(
      `e2e catalog text: no spec spells a string removed since ${base}.`,
    );
    return 0;
  }
  const quote = (value) => JSON.stringify(value);
  console.error(
    `e2e catalog text: ${findings.length} spec line(s) still spell a string the catalogs no longer hold.`,
  );
  for (const { spec, line, old, next, path, key } of findings) {
    console.error(
      `  frontend/${spec}:${line}  ${quote(old)} -> ${next === undefined ? "(removed)" : quote(next)}  [frontend/${path}: ${key}]`,
    );
  }
  console.error(
    "Update each line to what the screen says now, then run that spec on the isolated stack.",
  );
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = main(process.argv.slice(2));
}
