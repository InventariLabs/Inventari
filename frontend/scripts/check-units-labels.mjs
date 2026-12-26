#!/usr/bin/env node
/**
 * check-units-labels.mjs
 *
 * The backend composes refusal sentences, so backend/app/i18n/_units.py mirrors
 * the frontend's `common:units.<symbol>` word for word per language.
 * `units.validation.*` is deliberately not mirrored, and symbols the backend
 * lacks are ignored.
 *
 * `common:units.<symbol>` is the only catalogue of unit words;
 * `items:uomNames.<name>` translates unit names, which is different. Checked:
 *   1. the backend mirror matches the screen;
 *   2. no second catalogue of unit words exists in the locales;
 *   3. no sentence puts punctuation right after a placeholder ending in a unit
 *      label (Polish "szt." has its own full stop).
 * A screen printing the raw symbol is the `unit-symbol-unresolved` detector's.
 *
 * Modes:
 *   node check-units-labels.mjs           # report and exit 1 on findings
 *   node check-units-labels.mjs --quiet   # findings only: no success line
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { maintainedLanguages } from "./maintained-languages.mjs";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const BACKEND_UNITS = resolve(ROOT, "../backend/app/i18n/_units.py");
const LOCALES = resolve(ROOT, "src/i18n/locales");
const LANGUAGES = maintainedLanguages(ROOT);

/** `{'sym': 'label', ...}` pairs of one language block in _units.py. */
export function parseBackendBlock(text, language) {
  const block = text.match(new RegExp(`'${language}':\\s*\\{([^}]*)\\}`, "s"));
  if (!block) return null;
  const labels = {};
  const pair = /'((?:[^'\\]|\\.)*)'\s*:\s*'((?:[^'\\]|\\.)*)'/g;
  for (const m of block[1].matchAll(pair)) {
    labels[m[1]] = m[2];
  }
  return labels;
}

/** The backend literal's language blocks, for the missing-language check. */
export function backendLanguages(text) {
  return [...text.matchAll(/^\s{4}'(\w{2})':\s*\{/gm)].map((m) => m[1]);
}

function compare(language, backend, frontend) {
  const findings = [];
  for (const [symbol, label] of Object.entries(backend)) {
    const theirs = frontend[symbol];
    if (theirs === undefined) {
      findings.push(
        `${language}: '${symbol}' missing from the frontend's units block`,
      );
    } else if (theirs !== label) {
      findings.push(
        `${language}: '${symbol}' is '${label}' in the backend mirror but '${theirs}' on the screen`,
      );
    }
  }
  return findings;
}

/** Every locale file of the app, core and modules alike. */
function localeFiles() {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".json")) files.push(full);
    }
  };
  walk(LOCALES);
  const modules = resolve(ROOT, "src/modules");
  for (const entry of readdirSync(modules, { withFileTypes: true })) {
    const i18n = resolve(modules, entry.name, "i18n");
    if (entry.isDirectory() && existsSync(i18n)) walk(i18n);
  }
  return files;
}

/** A second catalogue of unit words is a second answer waiting to differ. */
export function rivalCatalogues(files, read = (f) => readFileSync(f, "utf8")) {
  const found = [];
  for (const file of files) {
    const isCommon = file.endsWith(`/common.json`);
    let data;
    try {
      data = JSON.parse(read(file));
    } catch {
      continue;
    }
    if (data.uomSymbols) found.push(`${file}: uomSymbols`);
    if (!isCommon && data.units && typeof data.units === "object") {
      found.push(`${file}: units`);
    }
  }
  return found;
}

/**
 * Placeholders that end in a unit label (the label itself, or a reading built
 * from one); none may be followed by punctuation.
 */
export const UNIT_ENDING_PLACEHOLDERS = [
  "unit",
  "uom",
  "quantity",
  "remaining",
  "required",
  "available",
  "template_unit",
  "chosen_unit",
  "templateUnit",
  "chosenUnit",
];

/** A sentence that punctuates straight after a unit: "Plan 3 szt..". */
export function punctuationAfterUnit(
  files,
  read = (f) => readFileSync(f, "utf8"),
) {
  const found = [];
  const offends = new RegExp(
    `\\{\\{(?:${UNIT_ENDING_PLACEHOLDERS.join("|")})\\}\\}\\s*[.,;]`,
  );
  for (const file of files) {
    let data;
    try {
      data = JSON.parse(read(file));
    } catch {
      continue;
    }
    const walk = (node, path) => {
      if (node && typeof node === "object") {
        for (const [key, value] of Object.entries(node)) {
          walk(value, path ? `${path}.${key}` : key);
        }
      } else if (typeof node === "string" && offends.test(node)) {
        found.push(`${file}: ${path}`);
      }
    };
    walk(data, "");
  }
  return found;
}

/** Guarded, so a test importing the readers does not run the gate and exit. */
function main() {
  const quiet = process.argv.includes("--quiet");
  const findings = [];

  if (!existsSync(BACKEND_UNITS)) {
    console.error(`✗ backend mirror not found: ${BACKEND_UNITS}`);
    process.exit(1);
  }

  const backendText = readFileSync(BACKEND_UNITS, "utf8");
  const backendLangs = backendLanguages(backendText);
  for (const language of LANGUAGES) {
    const backend = parseBackendBlock(backendText, language);
    if (backend === null) {
      findings.push(`backend mirror has no '${language}' block`);
      continue;
    }
    if (!backendLangs.includes(language)) {
      findings.push(`backend mirror does not declare '${language}'`);
    }
    const commonPath = resolve(LOCALES, language, "common.json");
    if (!existsSync(commonPath)) {
      findings.push(`${language}: frontend locale not found: ${commonPath}`);
      continue;
    }
    const frontend = JSON.parse(readFileSync(commonPath, "utf8")).units ?? {};
    findings.push(...compare(language, backend, frontend));
  }

  const locales = localeFiles();
  for (const rival of rivalCatalogues(locales)) {
    findings.push(
      `${rival}: a second catalogue of unit words — the word lives in common:units.<symbol>`,
    );
  }
  for (const sentence of punctuationAfterUnit(locales)) {
    findings.push(
      `${sentence}: punctuation straight after the unit — "szt." carries its own full stop`,
    );
  }

  if (findings.length > 0) {
    // `--quiet` silences only the success line: a red gate must name findings.
    console.error(
      `✗ the unit-label mirror drifted from the screen (${findings.length}):`,
    );
    for (const f of findings) console.error(`  - ${f}`);
    console.error(
      "  fix _units.py or the locale's units block — both, word for word.",
    );
    process.exit(1);
  }
  if (!quiet) {
    console.log("✓ unit-label mirror matches the screen word for word");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
