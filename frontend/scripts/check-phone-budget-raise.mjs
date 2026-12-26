#!/usr/bin/env node
/**
 * check-phone-budget-raise.mjs
 *
 * A screen's `budget.jsKiB` may only rise together with a fresh measurement,
 * else it is a number nobody measured. Judged from the merge base to the working
 * tree: a raised ceiling needs a `measured` block (`loadMs`, `wireKiB`, `date`)
 * that differs from the base's and is not older. Lowering needs none; a screen
 * new to the file needs its own.
 *
 * The frontend container has no git, so `make check-frontend` runs this on the
 * host:
 *
 *   node frontend/scripts/check-phone-budget-raise.mjs --base origin/dev
 *   node frontend/scripts/check-phone-budget-raise.mjs
 *     # the base is $DIFF_BASE_REF, then $FLOTA_BASE, then origin/dev
 *
 * Exit 2 when the base cannot be read: a gate must not pass on nothing.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const BUDGET_PATH = "frontend/scripts/phone-budget.json";

/**
 * Screens whose `budget.jsKiB` rose without a measurement, one sentence each.
 * `before` and `after` are phone-budget.json parsed at the base and in the
 * working tree.
 */
export function raisedWithoutMeasurement(before, after) {
  const problems = [];
  const was = before?.screens ?? {};
  const is = after?.screens ?? {};
  for (const [screen, entry] of Object.entries(is)) {
    const now = entry?.budget?.jsKiB;
    if (typeof now !== "number") continue;
    const base = was[screen];
    const beforeKib = base?.budget?.jsKiB;
    if (typeof beforeKib !== "number") {
      if (!freshlyMeasured(undefined, entry)) {
        problems.push(
          `${screen}: a new screen with a ${now} KiB budget has no measured block — ` +
            "measure it on the phone profile and record the numbers with the budget.",
        );
      }
      continue;
    }
    if (now <= beforeKib) continue;
    if (!freshlyMeasured(base, entry)) {
      problems.push(
        `${screen}: jsKiB rose ${beforeKib} → ${now} without a fresh measurement — ` +
          `its measured block still says ${base?.measured?.date ?? "nothing"}. ` +
          "`make raise-phone-budget` measures the screens and sets the limits in one step.",
      );
    }
  }
  return problems;
}

/** Whether `entry` carries a measurement that is not the base's own record. */
function freshlyMeasured(base, entry) {
  const measured = entry?.measured;
  if (!measured || !/^\d{4}-\d{2}-\d{2}$/.test(measured.date ?? "")) {
    return false;
  }
  const changed =
    JSON.stringify(measured) !== JSON.stringify(base?.measured ?? null);
  const baseDate = base?.measured?.date;
  const newer = typeof baseDate === "string" ? measured.date >= baseDate : true;
  return changed && newer;
}

function git(...args) {
  return execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function main(argv) {
  const at = argv.indexOf("--base");
  const ref =
    (at === -1 ? undefined : argv[at + 1]) ??
    process.env.DIFF_BASE_REF ??
    process.env.FLOTA_BASE ??
    "origin/dev";

  let mergeBase;
  let before;
  try {
    mergeBase = git("merge-base", ref, "HEAD").trim();
    before = JSON.parse(git("show", `${mergeBase}:${BUDGET_PATH}`));
  } catch (error) {
    console.error(
      `phone budget raise: cannot read ${BUDGET_PATH} since ${ref}: ` +
        `${error.stderr?.trim() || error.message}\n` +
        "Fetch it, or name another base with --base <ref> (DIFF_BASE_REF=<ref> also works).",
    );
    return 2;
  }

  const after = JSON.parse(
    readFileSync(resolve(ROOT, "scripts", "phone-budget.json"), "utf8"),
  );
  const problems = raisedWithoutMeasurement(before, after);
  if (problems.length > 0) {
    console.error(
      `check-phone-budget-raise: a budget may rise only with the measurement that justifies it (base ${mergeBase.slice(0, 10)}):`,
    );
    for (const problem of problems) console.error(`  ${problem}`);
    return 1;
  }
  console.log(
    `phone budget raise: no ceiling rose without a fresh measurement since ${ref} (${mergeBase.slice(0, 10)}).`,
  );
  return 0;
}

export { main };

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exit(main(process.argv.slice(2)));
}
