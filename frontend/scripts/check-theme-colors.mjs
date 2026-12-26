#!/usr/bin/env node
/**
 * check-theme-colors.mjs
 *
 * A colour class the theme does not define compiles to no CSS at all, unseen by
 * tsc, eslint, tests and the token-contrast gate (`text-warning-600` rendered as
 * body text).
 *
 * The theme has ramps for primary, accent, success, gray and 50–200 of
 * red/amber/blue; other names, including `warning`, `danger` and `info`, exist
 * only as tokens such as `text-on-warning` (UI_GUIDELINES §2). Checked against
 * the palette Tailwind resolves from tailwind.config.js:
 *   - `<text|bg|border|ring>-<name>-<step>`: name and step must exist;
 *   - `text-on-<name>`.
 *
 * Unchecked: bare forms (`text-center` vs `text-primary` is ambiguous) and
 * arbitrary values, except a bare status name (`text-danger`, `bg-warning/50`),
 * which can only be a colour that compiles to nothing. Interpolated class names
 * are invisible here.
 *
 * No baseline.
 *
 * Modes:
 *   node check-theme-colors.mjs          # report, exit 1 on findings
 *   node check-theme-colors.mjs --quiet  # exit code only
 */
import { readFileSync, readdirSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import resolveConfig from "tailwindcss/resolveConfig.js";
import tailwindConfig from "../tailwind.config.js";

// `import.meta.dirname` is the real directory under node and under vitest
// alike; the `import.meta.url` pathname is not.
const HERE = import.meta.dirname; // scripts/
const ROOT = resolve(HERE, ".."); // frontend/
const SRC = resolve(ROOT, "src");

/** Built-in colour keywords Tailwind always provides, defined outside the theme. */
const BUILT_INS = new Set(["inherit", "current", "transparent"]);

/**
 * Colour name → steps per utility namespace, as Tailwind resolves it. A string
 * value has no steps.
 */
const resolved = resolveConfig(tailwindConfig).theme;
const NAMESPACES = {
  text: resolved.textColor,
  bg: resolved.backgroundColor,
  border: resolved.borderColor,
  ring: resolved.ringColor,
};
/** `text-on-*` is the one compound the guidelines name; its keys live here. */
const ON_TOKENS = new Set(
  resolved.textColor?.on ? Object.keys(resolved.textColor.on) : [],
);
/**
 * Status names with no definition in any form; no real utility wears them.
 */
const STATUS_NAMES = new Set(["warning", "danger", "info", "error"]);

export function isScanned(rel) {
  if (!/\.tsx?$/.test(rel)) return false;
  if (/\.test\.tsx?$/.test(rel)) return false;
  return true;
}

function colorNameExists(utility, name) {
  const ns = NAMESPACES[utility];
  if (!ns) return false;
  return name in ns || BUILT_INS.has(name);
}

function stepExists(utility, name, step) {
  const value = NAMESPACES[utility]?.[name];
  return typeof value === "object" && value !== null && step in value;
}

/** Strips a side or offset prefix: in `l-danger`, `danger` is the colour. */
function withoutSidePrefix(rest) {
  const prefixed = rest.match(/^(?:[trblxyse]|offset)-(.+)$/);
  return prefixed ? prefixed[1] : rest;
}

/**
 * `{ name, step }` for a numeric colour class, or null. `border-l-4` and
 * `ring-offset-2` are widths; `border-l-accent-500` is a colour. An unknown name
 * with a step is the defect.
 */
function parseColorClass(utility, rest) {
  let candidate = rest;
  if (utility === "border" || utility === "ring") {
    candidate = withoutSidePrefix(rest);
    if (/^\d+$/.test(candidate)) return null; // border-b-2, ring-offset-2
    if (candidate.startsWith("spacing")) return null; // border-spacing-y-0
  }
  const step = candidate.match(/^(.+)-(\d+)$/);
  return step ? { name: step[1], step: step[2] } : null;
}

/**
 * Findings as `{ rule, line, text }`. Line-scoped, as class lists are often
 * interpolated template literals.
 */
export function findingsIn(rel, text) {
  const out = [];
  const lines = text.split("\n");

  lines.forEach((line, i) => {
    const at = { file: rel, line: i + 1 };

    for (const m of line.matchAll(
      /\b(text|bg|border|ring)-([a-z][a-z0-9-]*)/g,
    )) {
      const [, utility, rest] = m;
      const token = m[0].split(":").pop(); // `dark:text-warning-400` → the class

      // A trailing dash is prose (`the text-on-* half` in a comment) or the
      // head of an interpolation — not a complete class; both unjudgeable.
      if (rest.endsWith("-")) continue;

      const color = parseColorClass(utility, rest);
      if (color) {
        if (!colorNameExists(utility, color.name)) {
          out.push({ ...at, rule: "no-such-color", text: token });
        } else if (!stepExists(utility, color.name, color.step)) {
          out.push({ ...at, rule: "no-such-step", text: token });
        }
        continue;
      }

      // The sanctioned token pair half: `text-on-warning`, `text-on-muted`.
      if (utility === "text" && rest.startsWith("on-")) {
        if (!ON_TOKENS.has(rest.slice(3))) {
          out.push({ ...at, rule: "no-such-on-token", text: token });
        }
        continue;
      }

      // A bare status name is the one unambiguous bare form.
      const bare =
        utility === "border" || utility === "ring"
          ? withoutSidePrefix(rest)
          : rest;
      if (STATUS_NAMES.has(bare)) {
        out.push({ ...at, rule: "no-such-color", text: token });
      }
      // Every other bare form is ambiguous (text-center vs text-primary)
      // and stays unchecked — see the header.
    }
  });

  return out;
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function main() {
  const quiet = process.argv.includes("--quiet");
  const findings = [];
  for (const path of walk(SRC)) {
    const rel = relative(ROOT, path);
    if (!isScanned(rel)) continue;
    findings.push(...findingsIn(rel, readFileSync(path, "utf8")));
  }

  if (!quiet) {
    if (findings.length === 0) {
      console.log(
        "check-theme-colors: every colour class resolves in the theme",
      );
    } else {
      for (const f of findings) {
        console.log(
          `${f.file}:${f.line}: ${f.rule}: ${f.text} — no such colour in the resolved theme`,
        );
      }
      console.log(
        `\n${findings.length} finding(s). A class the theme does not define compiles to no rule; ` +
          "pair status text with its text-on-* token or add the ramp to tailwind.config.js.",
      );
    }
  }
  process.exitCode = findings.length > 0 ? 1 : 0;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(HERE, "check-theme-colors.mjs")
) {
  main();
}
