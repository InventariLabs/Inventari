import { lineAt, withoutComments } from "./lib.mjs";

/**
 * Text on a translucent wash of its own colour, e.g. `text-amber-500` on
 * `bg-amber-500/10` (1.99:1; a 12px label needs 4.5:1). Fix with the theme's
 * tint pair: `bg-<status>-50` (or `dark:bg-<status>-500/10`) with
 * `text-on-<status>`, or for primary `text-primary-700 dark:text-primary-500`.
 *
 * Reads one string literal at a time, so a tinted parent with a neutral-text
 * child is not a finding. `dark:` classes are skipped on both halves: the rule
 * is about the light theme.
 *
 * A colour that is identity rather than status is excused at the call site:
 *
 *   {\/* ui-pattern: contrast-wash — the swatch shows the colour the user
 *       picked, not a status; it carries no text *\/}
 */
const HUES =
  "red|amber|yellow|orange|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|primary|accent|success";

// Any translucent background of the hue: alpha makes it a wash.
const WASH = new RegExp(
  `(?<![\\w-])(?<!dark:)(?<!hover:)bg-(?:${HUES})-\\d{2,3}\\/\\d+`,
  "g",
);

// Shades 300–600 fail on their own wash in the light theme (600 under ~19px
// bold); 700+ passes.
const TEXT = new RegExp(
  `(?<![\\w-])(?<!dark:)(?<!hover:)text-(?:${HUES})-(\\d{2,3})(?:\\/\\d+)?`,
  "g",
);

const hueOf = (s) => s.replace(/^(?:bg|text)-/, "").replace(/-\d{2,3}.*$/, "");
const EXCEPTION = /ui-pattern:\s*contrast-wash\s*[—-]?\s*([^*}]+)/;
const MIN_REASON_WORDS = 5;
const LOOKBEHIND = 500;

export default {
  name: "contrast-wash",
  corpus: "scripts",
  says:
    "Text of a colour sits on a translucent wash of the same colour — the " +
    "pair measures 2–3.5:1 in the light theme, below AA for anything under " +
    "19px bold (UI_GUIDELINES §1.1).",
  advice:
    "Pair the status tint with its text half instead: bg-<status>-50 (plus\n" +
    "dark:bg-<status>-500/10 for dark mode) with text-on-<status> — or, on\n" +
    "the primary hue, text-primary-700 dark:text-primary-500. If the colour\n" +
    "is identity rather than status (a swatch, a chart glyph), say so at the\n" +
    "call site:\n" +
    "ui-pattern: contrast-wash — <why the token pair would be wrong here>.",

  run(files) {
    const findings = [];

    for (const file of files) {
      const text = withoutComments(file.text);

      // Every string literal, including classNames returned by helpers
      // (getSeverityColor and its kin).
      const literal = /'([^'\\\n]+)'|"([^"\\\n]+)"|`([^`\\]+)`/g;
      let lit;
      while ((lit = literal.exec(text)) !== null) {
        const s = lit[1] ?? lit[2] ?? lit[3] ?? "";
        if (!s.includes("bg-")) continue;

        const washHues = new Set();
        WASH.lastIndex = 0;
        let m;
        while ((m = WASH.exec(s)) !== null) washHues.add(hueOf(m[0]));
        if (washHues.size === 0) continue;

        TEXT.lastIndex = 0;
        while ((m = TEXT.exec(s)) !== null) {
          const shade = parseInt(m[1], 10);
          if (shade < 300 || shade > 600) continue;
          if (!washHues.has(hueOf(m[0]))) continue;

          // Raw text: blanking keeps offsets, and the exception is a comment.
          const before = file.text.slice(
            Math.max(0, lit.index - LOOKBEHIND),
            lit.index,
          );
          const reason = before.match(EXCEPTION)?.[1] ?? "";
          if (
            reason.trim().split(/\s+/).filter(Boolean).length >=
            MIN_REASON_WORDS
          )
            continue;

          findings.push(`${file.path}:${lineAt(text, lit.index)}`);
          break;
        }
      }
    }

    return { considered: files.length, findings };
  },
};
