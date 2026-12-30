#!/usr/bin/env node
/**
 * check-typed-decimal.mjs
 *
 * Turning a comma into a point without asking the reader's language records
 * "1,250", typed in English for more than a thousand, as 1.25. Only
 * `typedDecimal` in `src/utils/formatters.ts` may do it; a typed number is read
 * through it or its siblings there.
 *
 * Refused outside unit tests: `replace` or `replaceAll` with a pattern that
 * matches a comma and "." for the replacement. A place that reads no typed
 * number is listed in `ALLOWED` with the count it holds.
 */
import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";

import ts from "typescript";

import { isTestCode, parse, walk } from "./test-count-ratchet.mjs";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/

const READER = "src/utils/formatters.ts";

/** How many replacements a file may hold, each one saving nothing typed. */
const ALLOWED = {
  // Asks whether a cell being exported is a plain number or a formula, by the
  // rule the server holds too; the cell is written as it came.
  "src/lib/csv.ts": 1,
};

function matchesComma(node) {
  if (ts.isStringLiteralLike(node)) return node.text === ",";
  if (!ts.isRegularExpressionLiteral(node)) return false;
  const end = node.text.lastIndexOf("/");
  return new RegExp(node.text.slice(1, end)).test(",");
}

/** The lines of one file that turn a comma into a point. */
export function commaReplacements(source, fileName) {
  const file = parse(source, fileName);
  const lines = [];
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ["replace", "replaceAll"].includes(node.expression.name.text)
    ) {
      const [pattern, replacement] = node.arguments;
      if (
        replacement &&
        ts.isStringLiteralLike(replacement) &&
        replacement.text === "." &&
        matchesComma(pattern)
      ) {
        const at = node.expression.name.getStart(file);
        lines.push(file.getLineAndCharacterOfPosition(at).line + 1);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines;
}

function main() {
  let refused = 0;
  for (const full of walk(resolve(ROOT, "src")).sort()) {
    const path = relative(ROOT, full);
    if (!/\.tsx?$/.test(path) || path === READER || isTestCode(path)) continue;
    const lines = commaReplacements(readFileSync(full, "utf8"), path);
    const allowed = ALLOWED[path] ?? 0;
    if (lines.length <= allowed) continue;
    refused += 1;
    console.error(
      `${path}: comma turned into a point on line ${lines.join(", ")}; ` +
        `${allowed} allowed`,
    );
  }
  if (refused === 0) return 0;
  console.error(
    'Read a typed number with typedDecimal or typedNumber (src/utils/formatters.ts): "1,250" is not 1.25 in every language.',
  );
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  process.exit(main());
}
