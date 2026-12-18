#!/usr/bin/env node
/**
 * check-hand-built-tables.mjs
 *
 * A list of records is drawn with `<Table>` and `<Th>`
 * (`src/components/ui/Table.tsx`), which carry the header style, the caption,
 * the column scope and the sort state. A `<table>` written by hand has to
 * remember each of them. This counts the `<table>` elements outside that file.
 *
 * A ratchet, not a ban: each file's tables are recorded in
 * `hand-built-tables-baseline.json`; a file's count may fall, never rise, and
 * a new file starts at none.
 *
 * Modes:
 *   node check-hand-built-tables.mjs --baseline         # exit 1 where a file grew
 *   node check-hand-built-tables.mjs --write-baseline   # record the current counts
 */
import { resolve } from "node:path";

import ts from "typescript";

import { isTestCode, parse, runRatchet } from "./test-count-ratchet.mjs";

const PRIMITIVE = "src/components/ui/Table.tsx";

/** Whether the ratchet reads this path, relative to `frontend/`. */
export function isScanned(path) {
  return path.endsWith(".tsx") && !isTestCode(path) && path !== PRIMITIVE;
}

/** The `<table>` elements in one file's JSX. */
export function countTables(source, fileName) {
  let count = 0;
  const visit = (node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) &&
      node.tagName.text === "table"
    )
      count++;
    ts.forEachChild(node, visit);
  };
  visit(parse(source, fileName));
  return count;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  process.exit(
    runRatchet({
      argv: process.argv.slice(2),
      baseline: "hand-built-tables-baseline.json",
      scans: isScanned,
      count: countTables,
      noun: "hand-built tables",
      advice:
        "Use <Table caption=…> and <Th> from @/components/ui/Table (UI_GUIDELINES §14.1).",
    }),
  );
}
