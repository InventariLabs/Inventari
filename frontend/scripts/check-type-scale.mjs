#!/usr/bin/env node
/**
 * check-type-scale.mjs
 *
 * The type scale is 10 / 12 / 14 / 16 / 18 / 20, and each weight has one job:
 *
 *   1. `text-[Npx]` is allowed only at 10px, the micro-label token; every other
 *      size is a Tailwind step.
 *   2. No step above `text-xl` (20px), with or without a prefix. `EXCEPTIONS`
 *      names the few places that need one, each with its reason. A headline
 *      figure is written `text-xl` too: `.stat-figure` in index.css draws it
 *      larger than its step from `md` up, so `StatStrip` needs no exception.
 *   3. `font-semibold` marks a title, so it may not sit on `text-xs` or
 *      `text-[10px]`, which are label roles.
 *   4. `font-bold` is retired, except on monospace: on a serial number only
 *      weight separates a code from prose.
 *
 * Baseline: type-scale-baseline.json.
 *
 * Modes:
 *   node check-type-scale.mjs                    # report, exit 1 on findings
 *   node check-type-scale.mjs --baseline         # only findings not baselined
 *   node check-type-scale.mjs --write-baseline   # re-anchor the baseline
 *   node check-type-scale.mjs --quiet            # exit code only
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

// `import.meta.dirname` is the real directory under node and under vitest
// alike; the `import.meta.url` pathname is not (a URL on vitest's jsdom).
const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const SRC = resolve(ROOT, "src");
const BASELINE = resolve(ROOT, "scripts", "type-scale-baseline.json");

/** The one bracketed size the product is allowed to write by hand. */
const ALLOWED_PX = new Set([10]);
/** A Tailwind step above `text-xl`; a prefix or a `/8` line height is no excuse. */
const LARGE_STEP = /(?<![\w-])text-([2-9]xl)(?![\w-])/g;
/** Files that may write a larger step: which ones, and why. */
export const EXCEPTIONS = {
  "modules/recipes/components/StepCard.tsx": {
    steps: ["2xl", "3xl"],
    reason: "the active step and its timer are read across the kitchen",
  },
  "pages/AuthLayout.tsx": {
    steps: ["5xl"],
    reason: "the product's name on the brand panel is a logo, not a title",
  },
};
/** Sizes below `text-sm`, where a title weight has no business. */
const LABEL_SIZES = /text-\[10px\]|text-xs(?![a-z-])/;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

export function isScanned(rel) {
  if (!/\.tsx?$/.test(rel)) return false;
  if (/\.test\.tsx?$/.test(rel)) return false;
  return true;
}

/**
 * Findings in one file, as `{ rule, line, text }`. Scans lines, not string
 * literals, which would miss conditional classes in interpolated templates.
 */
export function findingsIn(rel, text) {
  const out = [];
  const lines = text.split("\n");

  lines.forEach((line, i) => {
    const at = { file: rel, line: i + 1 };

    for (const m of line.matchAll(/text-\[(\d+)px\]/g)) {
      const px = Number(m[1]);
      if (!ALLOWED_PX.has(px)) {
        out.push({ ...at, rule: "size", text: `text-[${px}px]` });
      }
    }

    // Before the monospace exemption, which is about weight and not size.
    for (const m of line.matchAll(LARGE_STEP)) {
      if (!EXCEPTIONS[rel]?.steps.includes(m[1])) {
        out.push({ ...at, rule: "size-large", text: `text-${m[1]}` });
      }
    }

    // A monospace code is exempt from both weight rules.
    if (line.includes("font-mono")) return;

    // Size and weight may sit on different lines (parent and child), so the
    // size is looked for up to two lines back.
    const nearby = lines.slice(Math.max(0, i - 2), i + 1).join(" ");
    if (line.includes("font-semibold") && LABEL_SIZES.test(nearby)) {
      out.push({ ...at, rule: "weight-small", text: "font-semibold" });
    }
    if (line.includes("font-bold")) {
      out.push({ ...at, rule: "weight-bold", text: "font-bold" });
    }
  });

  return out;
}

const HINTS = {
  size: "Only text-[10px] may be written by hand; use a Tailwind step (§1.2).",
  "size-large":
    "The scale ends at text-xl; a headline figure is a StatStrip or a StatFigure, which draws its text-xl larger from md up (§1.2).",
  "weight-small":
    "font-semibold marks a title; a label at text-xs or 10px takes font-medium (§1.2).",
  "weight-bold":
    "font-bold is retired from the interface — font-semibold for a title, and only a font-mono code keeps bold (§1.2).",
};

/** A finding's identity, stable across edits that move it up or down a file. */
const key = (f) => `${f.file}::${f.rule}::${f.text}`;

function main() {
  const args = process.argv.slice(2);
  const files = walk(SRC)
    .map((f) => relative(SRC, f).split("\\").join("/"))
    .filter(isScanned);

  const all = files.flatMap((rel) =>
    findingsIn(rel, readFileSync(resolve(SRC, rel), "utf8")),
  );

  if (args.includes("--write-baseline")) {
    const keys = [...new Set(all.map(key))].sort();
    writeFileSync(BASELINE, JSON.stringify(keys, null, 2) + "\n");
    console.log(`type-scale: baseline written with ${keys.length} entr(ies).`);
    process.exit(0);
  }

  let findings = all;
  if (args.includes("--baseline")) {
    const known = new Set(
      existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : [],
    );
    findings = all.filter((f) => !known.has(key(f)));
  }

  if (findings.length > 0) {
    console.error(`type-scale: ${findings.length} finding(s)\n`);
    for (const f of findings.slice(0, 40)) {
      console.error(`  ${f.file}:${f.line}  ${f.text}  — ${HINTS[f.rule]}`);
    }
    if (findings.length > 40) {
      console.error(`  … and ${findings.length - 40} more`);
    }
    process.exit(1);
  }

  if (!args.includes("--quiet")) {
    console.log(`type-scale: all ${files.length} file(s) stay on the scale.`);
  }
  process.exit(0);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
