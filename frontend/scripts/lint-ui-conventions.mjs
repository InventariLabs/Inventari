#!/usr/bin/env node
/**
 * UI convention gate: rules a type-checker cannot see, the offending code
 * looking correct.
 *
 * The rules live in `ui-patterns/`, shared with the report (`npm run scan:ui`)
 * so the two cannot drift. `BLOCKING` in `ui-patterns/index.mjs` names those
 * that stop a commit and says what earns that.
 */
import { BLOCKING, DETECTORS } from "./ui-patterns/index.mjs";
import { scriptFiles, sourceFiles } from "./ui-patterns/lib.mjs";

const files = sourceFiles();
const scripts = scriptFiles();
const enforced = DETECTORS.filter((detector) => BLOCKING.has(detector.name));

const summary = [];
let failed = false;

for (const detector of enforced) {
  const { considered, findings } = detector.run(
    detector.corpus === "scripts" ? scripts : files,
  );
  summary.push(`${detector.name} ${considered} file(s)`);
  if (findings.length === 0) continue;

  failed = true;
  console.error(`\n${detector.name}: ${detector.says}\n`);
  console.error(`${detector.advice}\n`);
  for (const finding of findings) console.error(`  src/${finding}`);
  console.error("");
}

if (failed) process.exit(1);

console.log(`ui-conventions: ${summary.join(", ")}, 0 violations`);
