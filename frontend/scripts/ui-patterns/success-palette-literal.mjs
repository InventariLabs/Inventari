import { lineAt, withoutComments } from "./lib.mjs";

/**
 * A raw `emerald-*` / `green-*` class where the `success-*` token exists
 * (UI_GUIDELINES §1.1): the token is theme-aware. `accent-*` is not the answer,
 * a profile repaints it with the brand colour (ADR-013). `red-*` is not claimed:
 * `destructive` has no 50–900 scale, so each case is a design decision.
 *
 * A colour that is identity rather than status is excused at the call site:
 *
 *   {\/* ui-pattern: palette-identity — the swatch shows the colour the user
 *       chose as their widget's identity, not a status *\/}
 */
const PALETTE_LITERAL =
  /\b(?:bg|text|border|ring|divide|from|via|to|fill|stroke|decoration|caret|shadow|outline)-(?:emerald|green)-(?:50|[1-9]00)\b/g;

const EXCEPTION = /ui-pattern:\s*palette-identity\s*[—-]?\s*([^*}]+)/;
const MIN_REASON_WORDS = 5;
const LOOKBEHIND = 500;

export default {
  name: "success-palette-literal",
  corpus: "scripts",
  says:
    "A raw emerald-*/green-* class pins one hue where success semantics are " +
    "meant — the success-* token is theme-aware and profile-repaintable, " +
    "the literal is neither (UI_GUIDELINES §1.1).",
  advice:
    "Swap the literal for the success-* scale (bg-success-500,\n" +
    "text-success-600, border-success-300, …) — same hue today, themed\n" +
    "tomorrow. If the colour is identity rather than status (a swatch the\n" +
    "user picked), say so at the call site:\n" +
    "ui-pattern: palette-identity — <why the token would be wrong here>.",

  run(files) {
    return paletteFindings(files, PALETTE_LITERAL);
  },
};

/**
 * Matches of `pattern` outside comments and without the `palette-identity`
 * exception; shared with `slate-palette-literal`.
 */
export function paletteFindings(files, pattern) {
  const findings = [];

  for (const file of files) {
    // Comment-free text, so a quoted example is not a finding; offsets survive
    // for the exception lookup.
    const text = withoutComments(file.text);

    pattern.lastIndex = 0;
    let m;
    while ((m = pattern.exec(text)) !== null) {
      const before = file.text.slice(Math.max(0, m.index - LOOKBEHIND), m.index);
      const reason = before.match(EXCEPTION)?.[1] ?? "";
      if (reason.trim().split(/\s+/).filter(Boolean).length >= MIN_REASON_WORDS)
        continue;

      findings.push(`${file.path}:${lineAt(text, m.index)}`);
    }
  }

  return { considered: files.length, findings };
}
