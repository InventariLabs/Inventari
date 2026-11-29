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
import { resolve } from "node:path";

import ts from "typescript";

import { parse, runRatchet } from "./test-count-ratchet.mjs";

export { grown, isTestCode } from "./test-count-ratchet.mjs";

/** The casts in one file that the type checker does not look through. */
export function countCasts(source, fileName) {
  const file = parse(source, fileName);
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

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  process.exit(
    runRatchet({
      argv: process.argv.slice(2),
      baseline: "test-casts-baseline.json",
      count: countCasts,
      noun: "unchecked casts",
      advice:
        "`as unknown as`, `as any` and `as never` hide a mock that drifted from the API. " +
        "Build the data with a factory from src/test/factories/, or type the mock itself (vi.mocked, satisfies).",
    }),
  );
}
