#!/usr/bin/env node
/**
 * check-raw-palette.mjs
 *
 * A module screen coloured from Tailwind's own palette keeps that colour in
 * the dark theme. `bg-white` stays a white card on a dark page, `text-zinc-900`
 * stays near-black on it, and `border-zinc-200` draws a bright frame: nothing
 * fails, the screen simply ignores the theme. The theme's colours are CSS
 * variables that flip with it — `text-on`, `text-on-muted`, `bg-surface-card`,
 * `border-border`, a status tint (`bg-red-50`) with its `text-on-danger`.
 *
 * A colour class is raw when the colour it names resolves, in the Tailwind
 * theme as configured, to a literal value rather than a CSS variable:
 * `bg-white`, `text-zinc-500`, `border-teal-700`, `text-red-700` (red's
 * 50–200 tints are variables, its higher steps are not), and an arbitrary
 * value that spells a colour (`bg-[#fff]`, a gradient of hex stops). The
 * answer is read from tailwind.config.js, so a ramp turned into variables
 * starts passing without this script learning its name.
 *
 * Scope: module screens, `src/modules/` outside tests. A print preview draws
 * paper, which is white in either theme, so its file is listed under `print`
 * in the baseline with the reason, and its raw colours are not counted.
 *
 * A ratchet: `counts` in raw-palette-baseline.json records each file's raw
 * classes. A file's count may fall, never rise, and a file not listed starts
 * at none, so a new module cannot ship without the tokens.
 *
 * Modes:
 *   node check-raw-palette.mjs                    # report every raw class, exit 1 on any
 *   node check-raw-palette.mjs --baseline         # exit 1 where a file grew
 *   node check-raw-palette.mjs --write-baseline   # record the current counts
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import resolveConfig from "tailwindcss/resolveConfig.js";

import tailwindConfig from "../tailwind.config.js";
import { blankComments } from "./source-text.mjs";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const MODULES = resolve(ROOT, "src/modules");
const BASELINE_PATH = resolve(ROOT, "scripts/raw-palette-baseline.json");

const theme = resolveConfig(tailwindConfig).theme;

/** Each colour utility and the theme key its colour names are looked up in. */
const NAMESPACES = {
  text: theme.textColor,
  bg: theme.backgroundColor,
  border: theme.borderColor,
  divide: theme.divideColor,
  ring: theme.ringColor,
  "ring-offset": theme.ringOffsetColor,
  outline: theme.outlineColor,
  fill: theme.fill,
  stroke: theme.stroke,
  from: theme.gradientColorStops,
  via: theme.gradientColorStops,
  to: theme.gradientColorStops,
  decoration: theme.textDecorationColor,
  accent: theme.accentColor,
  caret: theme.caretColor,
  placeholder: theme.placeholderColor,
  shadow: theme.boxShadowColor,
};

/** Keywords that are no colour of their own: they take the one around them. */
const NEUTRAL = new Set(["inherit", "currentColor", "transparent"]);

/**
 * A class token: variants, the utility (a border with its side), and the
 * rest, which may name a colour. Bounded by what can stand around a class
 * in a string: whitespace, a quote, a backtick or a template hole.
 */
const CLASS = new RegExp(
  String.raw`(?<=^|[\s"'\`{}])(?:[\w\[\]&>*-]+:)*!?` +
    String.raw`(ring-offset|border-[xytrblse]|${Object.keys(NAMESPACES).join("|")})` +
    String.raw`-(\[[^\]\s]+\]|[a-z][\w-]*)(?:\/[\w.]+)?(?=$|[\s"'\`{}$])`,
  "g",
);

/** The value the theme gives `rest` under one utility, or undefined. */
export function colourOf(utility, rest) {
  const namespace =
    NAMESPACES[utility.startsWith("border") ? "border" : utility];
  if (!namespace) return undefined;
  const parts = rest.split("-");
  for (let i = parts.length; i >= 1; i--) {
    const entry = namespace[parts.slice(0, i).join("-")];
    if (entry === undefined) continue;
    const key = parts.slice(i).join("-");
    if (typeof entry === "string") return key === "" ? entry : undefined;
    const value = key === "" ? entry.DEFAULT : entry[key];
    return typeof value === "string" ? value : undefined;
  }
  return undefined;
}

/** Whether a class names a colour that does not follow the theme. */
export function isRaw(utility, rest) {
  if (rest.startsWith("[")) {
    const value = rest.slice(1, -1);
    return (
      !value.includes("var(") &&
      /#[0-9a-f]{3,8}(?![0-9a-f])|\b(?:rgb|hsl)a?\(/i.test(value)
    );
  }
  const value = colourOf(utility, rest);
  if (value === undefined || NEUTRAL.has(value)) return false;
  return !value.includes("var(");
}

/** `{ line, text }` for every raw colour class in one file's source. */
export function rawClassesIn(source) {
  const found = [];
  blankComments(source)
    .split("\n")
    .forEach((line, index) => {
      for (const match of line.matchAll(CLASS)) {
        // The printed page is paper in either theme.
        if (/(^|:)print:/.test(match[0])) continue;
        if (isRaw(match[1], match[2]))
          found.push({ line: index + 1, text: match[0] });
      }
    });
  return found;
}

export function isScanned(rel) {
  return (
    /\.tsx?$/.test(rel) &&
    !/\.test\.tsx?$/.test(rel) &&
    !/(^|\/)__tests__\//.test(rel)
  );
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** Files whose count went up, or that are new, against the recorded counts. */
export function grown(counts, recorded) {
  return Object.entries(counts)
    .filter(([file, count]) => count > (recorded[file] ?? 0))
    .map(([file, count]) => ({ file, count, allowed: recorded[file] ?? 0 }));
}

function main(argv) {
  const baseline = existsSync(BASELINE_PATH)
    ? JSON.parse(readFileSync(BASELINE_PATH, "utf8"))
    : { print: {}, counts: {} };
  const findings = {};
  for (const full of walk(MODULES).sort()) {
    const rel = relative(ROOT, full);
    if (!isScanned(rel) || rel in baseline.print) continue;
    const found = rawClassesIn(readFileSync(full, "utf8"));
    if (found.length > 0) findings[rel] = found;
  }
  const counts = Object.fromEntries(
    Object.entries(findings).map(([file, found]) => [file, found.length]),
  );

  if (argv.includes("--write-baseline")) {
    writeFileSync(
      BASELINE_PATH,
      JSON.stringify({ print: baseline.print, counts }, null, 2) + "\n",
    );
    console.log(
      `raw palette baseline written: ${Object.values(counts).reduce((a, b) => a + b, 0)} classes`,
    );
    return 0;
  }

  const recorded = argv.includes("--baseline") ? baseline.counts : {};
  const over = grown(counts, recorded);
  for (const { file, count, allowed } of over) {
    console.error(`${file}: ${count} raw palette classes, ${allowed} recorded`);
    for (const { line, text } of findings[file])
      console.error(`  ${file}:${line}  ${text}`);
  }
  if (over.length > 0) {
    console.error(
      "A module screen takes its colours from the theme, so they flip with it: " +
        "text-on / text-on-secondary / text-on-muted for text, bg-surface-card / bg-surface-raised for " +
        "surfaces, border-border for lines, a status tint (bg-red-50) with text-on-danger. " +
        "A print preview is listed under `print` in scripts/raw-palette-baseline.json with its reason.",
    );
    return 1;
  }
  const before = Object.values(recorded).reduce((a, b) => a + b, 0);
  const now = Object.values(counts).reduce((a, b) => a + b, 0);
  if (argv.includes("--baseline") && now < before)
    console.log(
      `raw palette classes fell to ${now} (baseline ${before}) — run with --write-baseline to lock it in.`,
    );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  process.exit(main(process.argv.slice(2)));
}
