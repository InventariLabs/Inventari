import {
  classNameAlternatives,
  classNameOf,
  lineAt,
  openingTags,
  NAMED_SIZE,
  sizeOf,
  withoutResponsive,
} from "./lib.mjs";

/**
 * `content` and `contentSm` are `h-auto` without vertical padding, so one line
 * of text renders 21px tall against a 44px touch floor.
 */
const UNSIZED = new Set(["content", "contentSm"]);

/**
 * `auto` is not a value: `content` is already `h-auto`. A zero counts in any
 * spelling: `0`, `0.0`, `[.0px]`, `py-0!`.
 */
const ZERO = "(?:0(?:\\.0+)?|\\[(?:0|0?\\.0+)[a-z%]*\\])(?=!?(?:$|[\\s\"'`}]))";
const VALUE = `(?!${ZERO})(?:${NAMED_SIZE}|full|screen|fit|min|max|\\d+(?:\\.5)?|\\[[^\\]]+\\])`;
const HEIGHT = new RegExp(`(?:^|[\\s"'\`{])(?:min-h|h|py|p)-${VALUE}`);

export default {
  name: "content-size-unpadded",
  says:
    'A <Button size="content"> that states no vertical padding, height or ' +
    "min-height is as tall as its own text — 21px for one line, half the " +
    "height of the controls beside it and well under the 44px touch floor " +
    "UI_GUIDELINES §2.10 asks for.",
  advice:
    "State the rhythm at the call site — `py-2 min-h-control md:min-h-10` for a\n" +
    "row of text — or ask for a size that carries its own height. This is\n" +
    "the mirror image of `button-size-override`: there the call site says a\n" +
    "dimension the variant already pins, here the variant pins none and the\n" +
    "call site says nothing either.",

  run(files) {
    const considered = new Set();
    const findings = [];

    for (const file of files) {
      for (const { tag, index } of openingTags(file.text, "Button")) {
        if (!UNSIZED.has(sizeOf(tag))) continue;

        considered.add(file.path);

        // Each ternary branch is asked separately: taken whole, one padded half
        // hides the bare one. Responsive spellings are stripped because the
        // rule reads what applies below `md`.
        const bare = classNameAlternatives(classNameOf(tag)).some(
          (alternative) => !HEIGHT.test(withoutResponsive(alternative)),
        );
        if (bare) findings.push(`${file.path}:${lineAt(file.text, index)}`);
      }
    }

    return { considered: considered.size, findings };
  },
};
