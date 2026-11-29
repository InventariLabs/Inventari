#!/usr/bin/env node
/**
 * check-test-real-timers.mjs
 *
 * A unit test that sleeps for a guessed number of milliseconds costs that time
 * on every run and still fails on a machine slower than the guess. This counts
 * the waits on a real timer in unit-test code:
 *
 * - `new Promise(…)` whose executor sets a timer with a delay;
 * - msw's `delay()`, a delay of its own or a number of milliseconds;
 * - the timers of `node:timers/promises` with a delay.
 *
 * A delay of zero is a turn of the event loop, not a wait, and is not counted
 * (`nextTurn` in `src/test/time.ts`). Wait for what the test is about instead:
 * `findBy…` / `waitFor`, `settle()`, `fakeClock()` with `passTime()`, or
 * `gate()`, all from there.
 *
 * A ratchet, not a ban: each file's waits are recorded in
 * `test-real-timers-baseline.json`; a file's count may fall, never rise, and a
 * new file starts at none. A test that hides a sleep where the count does not
 * look (a delay in a helper it calls, a polling loop on the clock) is for the
 * reviewer to catch.
 *
 * Modes:
 *   node check-test-real-timers.mjs --baseline         # exit 1 where a file grew
 *   node check-test-real-timers.mjs --write-baseline   # record the current counts
 */
import { resolve } from "node:path";

import ts from "typescript";

import { parse, runRatchet } from "./test-count-ratchet.mjs";

const TIMERS = new Set(["setTimeout", "setInterval"]);
const NODE_TIMERS = new Set(["node:timers/promises", "timers/promises"]);
const GLOBALS = new Set(["window", "globalThis", "global", "self"]);

/** Local names bound by `import { … } from` a module in `modules`. */
function importedFrom(file, modules, wanted) {
  const names = new Set();
  for (const statement of file.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !modules.has(statement.moduleSpecifier.text)
    )
      continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const { name, propertyName } of bindings.elements)
      if (wanted.has((propertyName ?? name).text)) names.add(name.text);
  }
  return names;
}

/** Whether a delay written as `node` can be anything but zero. */
const waits = (node) =>
  node !== undefined && !(ts.isNumericLiteral(node) && Number(node.text) === 0);

/** Whether a call sets a global timer: `setTimeout(…)`, `window.setInterval(…)`. */
function isGlobalTimer({ expression }, shadowed) {
  if (ts.isIdentifier(expression))
    return TIMERS.has(expression.text) && !shadowed.has(expression.text);
  return (
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    GLOBALS.has(expression.expression.text) &&
    TIMERS.has(expression.name.text)
  );
}

/** The waits on a real timer in one file. */
export function countRealWaits(source, fileName) {
  const file = parse(source, fileName);
  const mswDelays = importedFrom(file, new Set(["msw"]), new Set(["delay"]));
  const nodeTimers = importedFrom(file, NODE_TIMERS, TIMERS);
  let count = 0;

  const visit = (node, inPromise) => {
    if (ts.isCallExpression(node)) {
      const [first, second] = node.arguments;
      const name = ts.isIdentifier(node.expression)
        ? node.expression.text
        : null;
      if (mswDelays.has(name)) {
        // `delay()` waits a realistic while; "infinite" never answers.
        const infinite =
          first && ts.isStringLiteral(first) && first.text === "infinite";
        if (!infinite && (first === undefined || waits(first))) count++;
      } else if (nodeTimers.has(name)) {
        if (waits(first)) count++;
      } else if (
        inPromise &&
        isGlobalTimer(node, nodeTimers) &&
        waits(second)
      ) {
        count++;
      }
    }
    const promise =
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "Promise";
    ts.forEachChild(node, (child) => visit(child, inPromise || promise));
  };
  visit(file, false);
  return count;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  process.exit(
    runRatchet({
      argv: process.argv.slice(2),
      baseline: "test-real-timers-baseline.json",
      count: countRealWaits,
      noun: "real-timer waits",
      advice:
        "A unit test must not sleep on the wall clock. Wait for the result (findBy…/waitFor), or use " +
        "settle(), fakeClock() with passTime(), or gate() from src/test/time.ts.",
    }),
  );
}
