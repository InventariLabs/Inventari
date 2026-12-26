import {
  classNameOf,
  lineAt,
  openingTagsWithParent,
  withoutResponsive,
} from "./lib.mjs";

/** A class is a token: `\bflex\b` would also match `flex-col`. */
const TOKEN = (klass) => new RegExp(`(?:^|[\\s\`'\"])${klass}(?=$|[\\s\`'\"])`);

/** A flex container states its display; a direction alone does nothing. */
const FLEX_DISPLAY = TOKEN("(?:inline-)?flex");
/** The base (unmodified) direction — the one in force below the first `sm:`. */
const COLUMN_DIRECTION = TOKEN("flex-col(?:-reverse)?");
/**
 * `flex-1` and `basis-0`: in a column with no height the zero basis throws the
 * pinned height away (44px renders 21px). `grow` alone and `flex-auto` (basis
 * `auto`) keep 44px.
 */
const FLEX_FILL = TOKEN("(?:flex-1|basis-0)");
/**
 * A max-width variant (`max-sm:flex-col`) describes the narrow screen.
 * Min-width variants are dropped by `withoutResponsive`.
 */
const MAX_WIDTH_VARIANT = /(?:^|[\s`'"])max-[a-z0-9]+:([^\s`'"]+)/g;
/**
 * A definite height (`h-*`, `min-h-*` with a real length) gives the fill a box.
 * `auto`, `fit`, `min`, `max`, zero lengths (`0`, `px`, `[0…]`) and a bare
 * `max-h-*` leave the collapse standing (measured).
 */
const NOT_A_HEIGHT =
  "(?:auto|fit|min|max|0|px|\\[0(?:\\.0+)?[a-z%]*\\])(?=$|[\\s`'\"])";
const DEFINITE_HEIGHT = new RegExp(
  `(?:^|[\\s\`'"])(?:h-(?!${NOT_A_HEIGHT})|min-h-(?!${NOT_A_HEIGHT}))[^\\s\`'"]+`,
);

/** The classes a parent holds outside every responsive variant. */
const narrowState = (className) =>
  [...className.matchAll(MAX_WIDTH_VARIANT)].map((m) => m[1]).join(" ");

export default {
  name: "flex-1-in-a-column",
  says:
    "A button with a zero flex-basis (`flex-1`, `basis-0`, `grow basis-0`) " +
    "inside a flex row that is a column below `sm` — written as base " +
    "`flex flex-col sm:flex-row` or as the max-width variant `max-sm:flex-col` " +
    "— stakes the button's height on that column: flex-basis 0% becomes the " +
    "size along the main axis, displacing the height the size variant pins, " +
    "and a parent with no height of its own shrinks the button to its text " +
    "row — 20px where the variant promises 44. The phone, where the button " +
    "is pressed with a finger, is exactly the width that collapses.",
  advice:
    "Let the width carry the fill instead of the flex line: `w-full sm:w-auto`\n" +
    "keeps the phone full-width and the desktop intrinsic, which is what the\n" +
    "footer rows built on <SheetActions> already do. In a column `flex-1` is\n" +
    "a height claim; in a row it is a width one — say which you meant. When\n" +
    "the fill into a column is what you want, state the column's height in\n" +
    "its own className (`h-*`, `min-h-*`): the box a reader looks for to read\n" +
    "the intent is the box this rule reads.",

  // Limits: a parent className built by cn()/clsx() or a variable is given up
  // on, and a Button wrapped in another component hides its fill class. A child
  // of an actions row that keeps its own width says `!flex-none` (see
  // <SheetActions>).
  //
  // scripts/ stays outside ESLint: the detectors are lint code, and each
  // BLOCKING one has its own vitest file (`index.test.mjs` pins that).

  run(files) {
    const considered = new Set();
    const findings = [];

    for (const file of files) {
      for (const {
        tag,
        index,
        parentClassName,
        parentClassNameIsLiteral,
      } of openingTagsWithParent(file.text, "Button")) {
        const className = classNameOf(tag);
        const base = withoutResponsive(className ?? "");
        if (!FLEX_FILL.test(base)) continue;

        considered.add(file.path);

        // Only the direct parent counts, and only a literal className: `cn(...)`
        // only maybe applies what its text shows.
        if (!parentClassNameIsLiteral) continue;
        const parent = withoutResponsive(parentClassName);
        const narrow = narrowState(parentClassName);

        // The column this rule guards is the narrow one: base direction, or
        // the direction a max-width variant names for the phone. A column in
        // a max-width variant claims the narrow layout by construction; a
        // base one only counts where a display class makes it a container.
        const columnClaimed =
          COLUMN_DIRECTION.test(narrow) ||
          (COLUMN_DIRECTION.test(parent) &&
            (FLEX_DISPLAY.test(parent) || FLEX_DISPLAY.test(narrow)));
        if (!columnClaimed) continue;

        // A definite height makes the fill deliberate (`flex flex-col h-64`);
        // it counts where the column does.
        if (DEFINITE_HEIGHT.test(parent) || DEFINITE_HEIGHT.test(narrow))
          continue;
        findings.push(`${file.path}:${lineAt(file.text, index)}`);
      }
    }

    return { considered: considered.size, findings };
  },
};
