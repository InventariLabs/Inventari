// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it, expect } from "vitest";
import resolveConfig from "tailwindcss/resolveConfig";
import type { Config } from "tailwindcss";

/**
 * Error and warning text at the red/amber 600–800 steps follows the theme:
 * `text-red-600` on the dark red-50 tint and an amber-800 badge on amber-100
 * carry the ramp's light end in dark, so both clear 4.5:1. The steps resolve
 * to `--text-<name>-<step>` tokens, while `bg-*` and `border-*` keep the
 * fixed step so filled destructive buttons and red borders do not move.
 *
 * The first assert reads the resolved Tailwind theme, so removing the
 * `textColor` mapping — the exact regression this guards — fails even though
 * the tokens would still sit in index.css. The rest measures the token
 * values, because a mapping to a shade that does not carry is no fix.
 */

const configUrl = pathToFileURL(
  resolve(process.cwd(), "tailwind.config.js"),
).href;
const config = (await import(configUrl)).default as Config;
const theme = resolveConfig(config).theme;

const STEPS = ["600", "700", "800"] as const;
const COLOURS = ["red", "amber"] as const;

/** The resolved theme value under one colour ramp step, or "". */
function rampValue(
  namespace: Record<string, unknown> | undefined,
  name: string,
  step: string,
): string {
  const ramp = namespace?.[name];
  if (!ramp || typeof ramp !== "object") return "";
  const value = (ramp as Record<string, unknown>)[step];
  return typeof value === "string" ? value : "";
}

const textColors = theme.textColor as Record<string, unknown> | undefined;
const backgrounds = theme.backgroundColor as
  Record<string, unknown> | undefined;
const borders = theme.borderColor as Record<string, unknown> | undefined;

describe("status text steps resolve through the theme", () => {
  it.each(COLOURS.flatMap((c) => STEPS.map((s) => [c, s] as const)))(
    "%s-%s is a CSS variable, not a fixed palette step",
    (colour, step) => {
      expect(rampValue(textColors, colour, step)).toBe(
        `rgb(var(--text-${colour}-${step}) / <alpha-value>)`,
      );
    },
  );

  // The fixed steps a fill or border keeps: Tailwind's own values. Moving
  // one — through a variable or a hand-edited literal — fails.
  const FIXED = {
    red: { "600": "#dc2626", "700": "#b91c1c", "800": "#991b1b" },
    amber: { "600": "#d97706", "700": "#b45309", "800": "#92400e" },
  } as const;

  it.each(COLOURS.flatMap((c) => STEPS.map((s) => [c, s] as const)))(
    "the fill and border of %s-%s keep the fixed step",
    (colour, step) => {
      expect(rampValue(backgrounds, colour, step)).toBe(FIXED[colour][step]);
      expect(rampValue(borders, colour, step)).toBe(FIXED[colour][step]);
    },
  );
});

// Comments stripped: a token or rule that is commented out must not answer.
const CSS = readFileSync(
  resolve(process.cwd(), "src/index.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

function readBlock(selector: string): Record<string, string> {
  const start = CSS.indexOf(`\n${selector} {`);
  if (start === -1) throw new Error(`No ${selector} block in index.css`);
  const end = CSS.indexOf("\n}", start);
  const vars: Record<string, string> = {};
  for (const [, name, value] of CSS.slice(start, end).matchAll(
    /^\s*(--[\w-]+):\s*([^;]+);/gm,
  )) {
    vars[name] = value.trim();
  }
  return vars;
}

const light = readBlock(":root");
const dark = { ...light, ...readBlock(".dark") };

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(vars: Record<string, string>, token: string): number {
  const raw = vars[token];
  if (!raw) throw new Error(`Token ${token} is not defined`);
  const [r, g, b] = raw.split(/\s+/).map(Number);
  if ([r, g, b].some(Number.isNaN)) {
    throw new Error(`Token ${token} is not an "r g b" triple: ${raw}`);
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(
  vars: Record<string, string>,
  fg: string,
  bg: string,
): number {
  const a = luminance(vars, fg);
  const b = luminance(vars, bg);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

const AA = 4.5;

/** The tint each colour's text is drawn on: a callout and a badge. */
const OWN_TINT = { red: "--color-red-50", amber: "--color-amber-100" };

// The light theme keeps Tailwind's own steps, so nothing moves for a reader
// who never turns the theme dark. These are red-600/700/800 and
// amber-600/700/800.
const LIGHT_VALUES = {
  "--text-red-600": "220 38 38",
  "--text-red-700": "185 28 28",
  "--text-red-800": "153 27 27",
  "--text-amber-600": "217 119 6",
  "--text-amber-700": "180 83 9",
  "--text-amber-800": "146 64 14",
};

describe("status text steps in the light theme", () => {
  it.each(Object.entries(LIGHT_VALUES))(
    "%s keeps Tailwind's step",
    (token, value) => {
      expect(light[token]).toBe(value);
    },
  );
});

describe("status text steps in the dark theme", () => {
  const surfaces = ["--surface-card", "--surface-bg"];

  it.each(COLOURS.flatMap((c) => STEPS.map((s) => [c, s] as const)))(
    "%s-%s reads on a card, the page and its own tint",
    (colour, step) => {
      const token = `--text-${colour}-${step}`;
      for (const bg of [...surfaces, OWN_TINT[colour]]) {
        expect(contrast(dark, token, bg)).toBeGreaterThanOrEqual(AA);
      }
    },
  );

  // A badge sits inside a raised panel too, and the 100 tint is the darker
  // fill a few callouts use.
  it.each(COLOURS.flatMap((c) => STEPS.map((s) => [c, s] as const)))(
    "%s-%s reads on a raised surface and the darker tint",
    (colour, step) => {
      const token = `--text-${colour}-${step}`;
      const darker = colour === "red" ? "--color-red-100" : "--color-amber-50";
      for (const bg of ["--surface-raised", darker]) {
        expect(contrast(dark, token, bg)).toBeGreaterThanOrEqual(AA);
      }
    },
  );
});
