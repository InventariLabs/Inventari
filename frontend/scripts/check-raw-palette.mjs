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
 * `bg-white`, `text-zinc-500`, `border-teal-700`, `text-red-900` (red's
 * 50–200 tints and 600–800 text steps are variables, its other steps are
 * not), and an arbitrary value that spells a colour (`bg-[#fff]`, a gradient
 * of hex stops). The answer is read from tailwind.config.js, so a ramp turned
 * into variables starts passing without this script learning its name.
 *
 * Scope: module screens, `src/modules/` outside tests. A print preview draws
 * paper, which is white in either theme, so its file is listed in `PRINT`
 * below with the reason, and its raw colours are not counted.
 *
 * A ratchet judged against the line the change is merged onto, not against
 * stored numbers: every other branch moves a stored count, so a list kept
 * here goes stale before the change that wrote it is merged. For each module
 * source the change touches, the raw classes are counted now and at the
 * merge base; a count may fall, never rise, and a file that did not exist
 * there starts at none, so a new module cannot ship without the tokens. A
 * file the change does not touch passes whatever it holds.
 *
 * The container this runs in has no git, so the base is handed in:
 * raw-palette-base.mjs runs on the host first (`make check-frontend` does it,
 * with `$DIFF_BASE_REF`, else `$FLOTA_BASE`, else origin/dev) and writes the
 * touched files as they were there.
 *
 *   node check-raw-palette.mjs --base <file>   # exit 1 where a touched file's count rose
 *   node check-raw-palette.mjs                 # no base: report every raw class, exit 1 on any
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { relative, resolve } from "node:path";
import resolveConfig from "tailwindcss/resolveConfig.js";

import tailwindConfig from "../tailwind.config.js";
import { blankComments } from "./source-text.mjs";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const MODULES = resolve(ROOT, "src/modules");

/** Print previews: they draw paper, which is white in either theme. */
export const PRINT = {
  "src/modules/equipment/components/ProtocolPreviewDialog.tsx":
    "shows the hand-over protocol as it prints, on white paper",
  "src/modules/inventory/components/labels/LabelPreviewModal.tsx":
    "draws the label on white stock, as the printer will",
  "src/modules/recipes/components/RecipePrintView.tsx":
    "the recipe as printed: black on white",
  "src/modules/shared/components/BarcodeLabelSheet.tsx":
    "draws the label sheet as printed, on white paper",
  "src/modules/shared/components/BuiltInTemplatePreview.tsx":
    "previews a label template on white stock",
};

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

/** Whether a file's raw colours are judged at all. */
function judged(rel) {
  return isScanned(rel) && !(rel in PRINT);
}

/**
 * The touched files whose raw classes rose against the base. `current` maps
 * each module source now to its text; `touched` is what raw-palette-base.mjs
 * wrote: `{ path, from, before }`, `before` null for a file new to the base.
 * `added` lists every occurrence of a class the file now holds more often
 * than it did.
 */
export function rose(current, touched) {
  const over = [];
  for (const { path, before } of touched) {
    if (!judged(path) || !(path in current)) continue;
    const now = rawClassesIn(current[path]);
    const was = before === null ? [] : rawClassesIn(before);
    if (now.length <= was.length) continue;
    const times = (found) => {
      const count = new Map();
      for (const { text } of found) count.set(text, (count.get(text) ?? 0) + 1);
      return count;
    };
    const nowTimes = times(now);
    const wasTimes = times(was);
    over.push({
      file: path,
      count: now.length,
      allowed: was.length,
      added: now.filter(
        ({ text }) => nowTimes.get(text) > (wasTimes.get(text) ?? 0),
      ),
    });
  }
  return over;
}

const HOW =
  "A module screen takes its colours from the theme, so they flip with it: " +
  "text-on / text-on-secondary / text-on-muted for text, bg-surface-card / bg-surface-raised for " +
  "surfaces, border-border for lines, a status tint (bg-red-50) with text-on-danger. " +
  "A print preview is listed under PRINT in scripts/check-raw-palette.mjs with its reason.";

function main(argv) {
  const current = {};
  for (const full of walk(MODULES).sort()) {
    const rel = relative(ROOT, full);
    if (judged(rel)) current[rel] = readFileSync(full, "utf8");
  }

  const at = argv.indexOf("--base");
  if (at === -1) {
    let total = 0;
    for (const [file, source] of Object.entries(current)) {
      for (const { line, text } of rawClassesIn(source)) {
        console.error(`  ${file}:${line}  ${text}`);
        total += 1;
      }
    }
    if (total === 0) return 0;
    console.error(
      `${total} raw palette classes in module screens. No base was handed in, so ` +
        "there is nothing to tell this change's classes from the ones it found: " +
        "every one is listed. `make check-frontend` hands the base in " +
        "(scripts/raw-palette-base.mjs on the host, then --base <file>).\n" +
        HOW,
    );
    return 1;
  }

  const file = argv[at + 1];
  if (!file || !existsSync(resolve(file))) {
    console.error(
      `raw palette: no base file at ${file ?? "(none given)"}; write it with ` +
        "`node frontend/scripts/raw-palette-base.mjs --base <ref> --out <file>` on the host.",
    );
    return 2;
  }
  const snapshot = JSON.parse(readFileSync(resolve(file), "utf8"));
  const label = `${snapshot.ref} (${snapshot.mergeBase.slice(0, 10)})`;
  const over = rose(current, snapshot.files);
  for (const { file: path, count, allowed, added } of over) {
    console.error(
      `${path}: ${count} raw palette classes, ${allowed} at ${label}`,
    );
    for (const { line, text } of added)
      console.error(`  ${path}:${line}  ${text}`);
  }
  if (over.length > 0) {
    console.error(HOW);
    return 1;
  }
  console.log(
    `raw palette: no touched module screen gained a raw colour against ${label} ` +
      `(${snapshot.files.length} touched).`,
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  process.exit(main(process.argv.slice(2)));
}
