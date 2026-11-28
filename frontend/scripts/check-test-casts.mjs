#!/usr/bin/env node
/**
 * check-test-casts.mjs
 *
 * `as unknown as X`, `as any` and `as never` switch the type checker off. In
 * a test that is how a mock keeps a field the API dropped, or a number where
 * the wire sends a string: the screen is tested against a response no server
 * gives, and `tsc` stays green.
 *
 * A ratchet, not a ban: each file's casts are recorded in
 * `test-casts-baseline.json`; a file's count may fall, never rise, and a new
 * file starts at none. Build mock data with the typed factories in
 * `src/test/factories/`, then lower the baseline with `--write-baseline`.
 *
 * Modes:
 *   node check-test-casts.mjs --baseline         # exit 1 where a file grew
 *   node check-test-casts.mjs --write-baseline   # record the current counts
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";

import ts from "typescript";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const BASELINE = resolve(ROOT, "scripts/test-casts-baseline.json");

/** Paths are relative to `frontend/`: the specs and what only they import. */
export function isTestCode(path) {
  return /\.test\.tsx?$/.test(path) || path.startsWith("src/test/");
}

/** The casts in one file that the type checker does not look through. */
export function countCasts(source, fileName) {
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    false,
    fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  let count = 0;
  const unwrap = (node) =>
    ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node;
  const visit = (node) => {
    if (ts.isAsExpression(node)) {
      const inner = unwrap(node.expression);
      if (
        node.type.kind === ts.SyntaxKind.AnyKeyword ||
        node.type.kind === ts.SyntaxKind.NeverKeyword ||
        (ts.isAsExpression(inner) &&
          inner.type.kind === ts.SyntaxKind.UnknownKeyword)
      )
        count++;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return count;
}

/** The files holding more casts than `baseline` records for them. */
export function grown(counts, baseline) {
  return Object.entries(counts)
    .map(([file, count]) => ({ file, count, allowed: baseline[file] ?? 0 }))
    .filter(({ count, allowed }) => count > allowed);
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

function main(argv) {
  const counts = {};
  for (const full of walk(resolve(ROOT, "src")).sort()) {
    const path = relative(ROOT, full);
    if (!/\.tsx?$/.test(path) || !isTestCode(path)) continue;
    const count = countCasts(readFileSync(full, "utf8"), path);
    if (count > 0) counts[path] = count;
  }

  if (argv.includes("--write-baseline")) {
    writeFileSync(BASELINE, JSON.stringify(counts, null, 2) + "\n");
    console.log(`test cast baseline written: ${total(counts)}`);
    return 0;
  }

  const baseline = argv.includes("--baseline")
    ? JSON.parse(readFileSync(BASELINE, "utf8"))
    : {};
  const findings = grown(counts, baseline);
  for (const { file, count, allowed } of findings)
    console.error(`${file}: ${count} unchecked casts, ${allowed} recorded`);
  if (findings.length > 0) {
    console.error(
      "`as unknown as`, `as any` and `as never` hide a mock that drifted from the API. " +
        "Build the data with a factory from src/test/factories/, or type the mock itself (vi.mocked, satisfies).",
    );
    return 1;
  }
  const recorded = total(baseline);
  if (total(counts) < recorded)
    console.log(
      `test casts fell to ${total(counts)} (baseline ${recorded}) — run with --write-baseline to lock it in.`,
    );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  process.exit(main(process.argv.slice(2)));
}
