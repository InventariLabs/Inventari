/**
 * A ratchet over what the code of `src/` does (the unit-test code, unless the
 * caller says otherwise): each file's count of something is recorded in a
 * baseline; a file's count may fall, never rise, and a new file starts at none.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";

import ts from "typescript";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/

/** Paths are relative to `frontend/`: the specs and what only they import. */
export function isTestCode(path) {
  return /\.test\.tsx?$/.test(path) || path.startsWith("src/test/");
}

/** One TypeScript or TSX file, parsed; `parents` links each node to its parent. */
export function parse(source, fileName, { parents = false } = {}) {
  return ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    parents,
    fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

/** Every file under `dir`, directories descended into. */
export function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** The files holding more than `baseline` records for them. */
export function grown(counts, baseline) {
  return Object.entries(counts)
    .map(([file, count]) => ({ file, count, allowed: baseline[file] ?? 0 }))
    .filter(({ count, allowed }) => count > allowed);
}

const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

/**
 * Count `count(source, path)` over the files `scans` picks and hold it to the
 * baseline: `--baseline` fails where a file grew, `--write-baseline` records
 * the current counts. Returns the exit code.
 */
export function runRatchet({
  argv,
  baseline: baselineName,
  count,
  noun,
  advice,
  scans = isTestCode,
}) {
  const baselinePath = resolve(ROOT, "scripts", baselineName);
  const counts = {};
  for (const full of walk(resolve(ROOT, "src")).sort()) {
    const path = relative(ROOT, full);
    if (!/\.tsx?$/.test(path) || !scans(path)) continue;
    const found = count(readFileSync(full, "utf8"), path);
    if (found > 0) counts[path] = found;
  }

  if (argv.includes("--write-baseline")) {
    writeFileSync(baselinePath, JSON.stringify(counts, null, 2) + "\n");
    console.log(`${noun} baseline written: ${total(counts)}`);
    return 0;
  }

  const baseline = argv.includes("--baseline")
    ? JSON.parse(readFileSync(baselinePath, "utf8"))
    : {};
  const findings = grown(counts, baseline);
  for (const { file, count: found, allowed } of findings)
    console.error(`${file}: ${found} ${noun}, ${allowed} recorded`);
  if (findings.length > 0) {
    console.error(advice);
    return 1;
  }
  const recorded = total(baseline);
  if (total(counts) < recorded)
    console.log(
      `${noun} fell to ${total(counts)} (baseline ${recorded}) — run with --write-baseline to lock it in.`,
    );
  return 0;
}
