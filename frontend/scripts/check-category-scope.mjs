#!/usr/bin/env node
/**
 * check-category-scope.mjs
 *
 * A bare `useCategories()` returns every category, module-owned ones included:
 * right for naming existing rows, wrong for a picker, which would offer
 * categories no incoming item matches or the products list never shows.
 *
 * So each call must state its scope: `useAllCategories()` for naming existing
 * rows, `useScopedCategories()` for a general screen's picker or filter (with
 * `keepId` to keep a value a record carries), or the `excludeModuleContexts`
 * argument on a management screen with its own scope.
 *
 * Only an empty argument list is a finding, even one spread over lines.
 *
 * Modes:
 *   node check-category-scope.mjs                    # report and exit 1
 *   node check-category-scope.mjs --baseline         # only NEW findings fail
 *   node check-category-scope.mjs --write-baseline   # snapshot current
 *   node check-category-scope.mjs --quiet            # exit code only
 *
 * Baseline: frontend/scripts/category-scope-baseline.json. The goal is an empty
 * one.
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { blankComments } from "./source-text.mjs";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const SRC = resolve(ROOT, "src");
const BASELINE_PATH = resolve(ROOT, "scripts/category-scope-baseline.json");

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

export function isScanned(rel) {
  if (!/\.tsx?$/.test(rel)) return false;
  if (/\.test\.tsx?$/.test(rel)) return false;
  return true;
}

/**
 * The argument text of every `useCategories(...)` call in a file. Paren- and
 * brace-aware, since an argument can itself be a call or an object.
 */
export function callArguments(text, name = "useCategories") {
  const out = [];
  const opener = new RegExp(`\\b${name}\\s*\\(`, "g");
  let match;
  while ((match = opener.exec(text)) !== null) {
    const start = opener.lastIndex; // just after "("
    let depth = 1;
    let i = start;
    for (; i < text.length && depth > 0; i++) {
      const char = text[i];
      if (char === "(" || char === "{" || char === "[") depth++;
      else if (char === ")" || char === "}" || char === "]") depth--;
    }
    out.push({ index: match.index, args: text.slice(start, i - 1) });
  }
  return out;
}

/** Calls that name no scope at all. */
export function unscopedIn(rel, source) {
  const text = blankComments(source);
  return callArguments(text)
    .filter(({ args }) => args.trim() === "")
    .map(({ index }) => ({
      file: rel,
      line: text.slice(0, index).split("\n").length,
    }));
}

/** File and line: a bare call is one call, and moving it is not a new one. */
export function findingKey(f) {
  return f.file;
}

export function tally(findings) {
  const counts = new Map();
  for (const f of findings) {
    const key = findingKey(f);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function diffBaseline(findings, baselineCounts) {
  const current = tally(findings);
  const base = new Map(Object.entries(baselineCounts ?? {}));
  const added = [];
  const fixed = [];
  for (const [key, count] of current) {
    const was = base.get(key) ?? 0;
    if (count > was) added.push({ key, was, now: count });
  }
  for (const [key, was] of base) {
    const now = current.get(key) ?? 0;
    if (now < was) fixed.push({ key, was, now });
  }
  return { added, fixed, current };
}

function main() {
  const args = process.argv.slice(2);
  const useBaseline = args.includes("--baseline");
  const writeBaseline = args.includes("--write-baseline");
  const quiet = args.includes("--quiet");

  const files = walk(SRC)
    .map((f) => relative(SRC, f).split("\\").join("/"))
    .filter(isScanned);

  const findings = files.flatMap((rel) =>
    unscopedIn(rel, readFileSync(resolve(SRC, rel), "utf8")),
  );

  if (writeBaseline) {
    writeFileSync(
      BASELINE_PATH,
      JSON.stringify(
        {
          unscoped: Object.fromEntries([...tally(findings)].sort()),
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      `category-scope baseline written: ${findings.length} bare call(s) → scripts/category-scope-baseline.json`,
    );
    process.exit(0);
  }

  const baseline =
    useBaseline && existsSync(BASELINE_PATH)
      ? JSON.parse(readFileSync(BASELINE_PATH, "utf8")).unscoped
      : {};
  const { added, fixed } = diffBaseline(findings, baseline);

  if (added.length > 0) {
    console.error(
      `\ncategory-scope: ${added.length} NEW bare useCategories() call(s)\n`,
    );
    for (const { key, was, now } of added) {
      console.error(was === 0 ? `  ${key}` : `  ${key}  (${was} → ${now})`);
    }
    console.error(
      "\nSay which categories the screen means: `useAllCategories()` when " +
        "the list names rows that already stand somewhere, " +
        "`useScopedCategories()` when the screen offers a picker or a " +
        "filter, or an explicit `excludeModuleContexts` argument for a " +
        "management screen with its own scope.",
    );
    process.exit(1);
  }

  if (!quiet) {
    const total = [...tally(findings).values()].reduce((a, b) => a + b, 0);
    console.log(
      `category-scope: ${files.length} file(s) scanned, ${total} bare call(s) (all in the baseline).`,
    );
    if (fixed.length > 0) {
      console.log(
        `✓ ${fixed.length} baseline entr(y/ies) improved — run --write-baseline to refresh.`,
      );
    }
  }
  process.exit(0);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
