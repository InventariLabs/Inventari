import { lineAt, withoutComments } from "./lib.mjs";

/**
 * A focus ring drawn by hand in a palette step, a faint shade or no colour.
 *
 * `--ring` is the one colour measured against every surface and palette
 * (`profilePaletteContrast.test.ts`); a step such as `ring-primary-500` is
 * 2.5:1 on white where focus needs 3:1. The `ring-ring/20` glow is decoration,
 * so it stands only beside the `border-ring` that carries the contrast. Red is
 * the error state, which keeps its hue in focus.
 *
 * Reads one string literal at a time: a class list split over two literals
 * keeps the glow and its border, and a ring's width and colour, in the same one.
 */
const FOCUS =
  "(?<![\\w-])(?:peer-|group-)?focus(?:-visible|-within)?:(?:after:|before:)?";
const STEP = new RegExp(
  `${FOCUS}(?:ring|border|outline)-(?!red-)[a-z]+-\\d{2,3}\\b`,
);
const FAINT = new RegExp(`${FOCUS}ring-ring\\/\\d+`);
const BORDER = new RegExp(`${FOCUS}border-ring\\b`);
const WIDTH = new RegExp(`${FOCUS}ring(?:-\\d)?(?![\\w-])`);
const COLOUR = new RegExp(`${FOCUS}ring-(?:ring|red-\\d{2,3})\\b`);

const LITERAL = /'([^'\\\n]+)'|"([^"\\\n]+)"|`([^`\\]+)`/g;

export default {
  name: "focus-ring-token",
  corpus: "scripts",
  says:
    "A focus ring names a palette step, a faint shade or no colour — only the " +
    "`ring` token is measured at 3:1 on every surface and palette " +
    "(UI_GUIDELINES §1.1).",
  advice:
    "Leave the class out: a focused element gets the shared outline by itself.\n" +
    "Where the ring must be drawn by hand, use focus-visible:ring-2\n" +
    "focus-visible:ring-ring; on a field, focus-visible:border-ring with the\n" +
    "focus-visible:ring-ring/20 glow.",

  run(files) {
    const findings = [];

    for (const file of files) {
      const text = withoutComments(file.text);
      for (const match of text.matchAll(LITERAL)) {
        const classes = match[1] ?? match[2] ?? match[3];
        if (
          STEP.test(classes) ||
          (FAINT.test(classes) && !BORDER.test(classes)) ||
          (WIDTH.test(classes) && !COLOUR.test(classes))
        ) {
          findings.push(`${file.path}:${lineAt(text, match.index)}`);
        }
      }
    }

    return { considered: files.length, findings };
  },
};
