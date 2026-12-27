import {
  classNameOf,
  lineAt,
  openingTags,
  NAMED_SIZE,
  sizeOf,
  withoutResponsive,
} from "./lib.mjs";

/**
 * Which dimension each `size` pins with a responsive modifier. `cn()` is
 * twMerge, which resolves conflicts per variant group: a plain `h-8` displaces
 * `h-11` but leaves `md:h-10`, so the override silently loses on desktop. Sizes
 * without modifiers (`lg`, `iconSm`, `inline`) are safe and absent.
 */
const PINNED = {
  default: ["h"],
  md: ["h"],
  sm: ["h"],
  icon: ["h", "w"],
};

const VALUE = `(?:${NAMED_SIZE}|auto|full|screen|fit|min|max|\\d+(?:\\.5)?|\\[[^\\]]+\\])`;

function pinnedDimensionIn(className, dimensions) {
  const plain = withoutResponsive(className);

  return dimensions.some((dim) => {
    const pattern = `(?:min-|max-)?(?:${dim}|size)-${VALUE}`;
    if (!new RegExp(`(?:^|[\\s"'\`{])${pattern}`).test(plain)) return false;

    // Answering at the variant's own breakpoint (`h-auto md:h-auto`) holds at
    // every width, so it is not flagged.
    return !new RegExp(`\\bmd:${pattern}`).test(className);
  });
}

/**
 * Shared with the narrower `icon-button-size` gate, so the two cannot disagree
 * about what the class is.
 */
export function scan(files, sizes = Object.keys(PINNED)) {
  const considered = new Set();
  const findings = [];

  for (const file of files) {
    for (const { tag, index } of openingTags(file.text, "Button")) {
      const size = sizeOf(tag);
      if (!sizes.includes(size)) continue;

      const className = classNameOf(tag);
      if (!className) continue;

      considered.add(file.path);
      if (pinnedDimensionIn(className, PINNED[size]))
        findings.push(`${file.path}:${lineAt(file.text, index)}`);
    }
  }

  return { considered: considered.size, findings };
}

export default {
  name: "button-size-override",
  says:
    "A dimension class in a <Button> className fights a `size` variant that " +
    "pins that dimension responsively — the class applies below `md` and is " +
    "dropped above it, so the button is one size on a phone and another on " +
    "every desktop, with nothing in the code to show it.",
  advice:
    'Ask for the size instead: size="iconSm" (32px), size="lg", or\n' +
    'size="inline" (intrinsic). If no size fits, add one to Button.tsx\n' +
    "without responsive modifiers, the way `iconSm` is written — a size\n" +
    "below the touch floor is a variant, not an override.",

  run(files) {
    const considered = new Set();
    const findings = [];

    for (const file of files) {
      for (const { tag, index } of openingTags(file.text, "Button")) {
        const dimensions = PINNED[sizeOf(tag)];
        if (!dimensions) continue;

        const className = classNameOf(tag);
        if (!className) continue;

        considered.add(file.path);
        if (pinnedDimensionIn(className, dimensions))
          findings.push(`${file.path}:${lineAt(file.text, index)}`);
      }
    }

    return { considered: considered.size, findings };
  },
};
