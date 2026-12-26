#!/usr/bin/env node
/**
 * check-en-spelling.mjs
 *
 * The product says "organization"; a British "organisation" in the copy makes
 * search-by-word miss matches.
 *
 * Only English catalogs are scanned (`src/i18n/locales/en/` and every module's
 * `i18n/en.json`): French and German spell it with an s. Fails on any casing,
 * naming file and line.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

export function lineOffends(line) {
  return /organisation/i.test(line);
}

/** Scans the given files and returns one `path:line` string per offender. */
export function collectOffenders(paths) {
  const offenders = [];
  for (const path of paths) {
    const lines = readFileSync(path, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (lineOffends(line)) {
        offenders.push(`${path}:${i + 1}: ${line.trim().slice(0, 120)}`);
      }
    });
  }
  return offenders;
}

function walk(dir, fileName, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, fileName, out);
    else if (
      entry.endsWith(".json") &&
      (fileName === null || entry === fileName)
    )
      out.push(full);
  }
  return out;
}

function runCli() {
  // Every JSON under the English locale tree; a module carries exactly one
  // English catalog, named en.json under i18n/.
  const files = [
    ...walk(join(ROOT, "i18n", "locales", "en"), null),
    ...walk(join(ROOT, "modules"), "en.json"),
  ];
  const offenders = collectOffenders(files);

  if (offenders.length > 0) {
    console.error(
      `check-en-spelling: ${offenders.length} line(s) use "organisation" — the English catalogs spell it "organization" (French and German catalogs are not scanned):\n` +
        offenders.map((o) => `  ${o}`).join("\n"),
    );
    process.exit(1);
  }

  console.log("check-en-spelling: OK — one spelling in the English catalogs");
}

// CLI only. Under vitest `import.meta.url` carries a `/@fs/` prefix, so this is
// false on import and the test loads the rule without running the gate.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  runCli();
}
