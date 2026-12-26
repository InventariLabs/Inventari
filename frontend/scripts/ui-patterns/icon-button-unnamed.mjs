import {
  classNameAlternatives,
  lineAt,
  openingTags,
  tagEnd,
  withoutComments,
} from "./lib.mjs";

/**
 * A button holding only an SVG is announced as just "button". It needs an
 * `aria-label`: `title` never shows on touch and some readers skip it.
 *
 * A candidate is a button declaring an icon size, or one whose content is only
 * icons whatever its size.
 */

const ICON_SIZES = /size=\{?["']?(icon|iconSm|iconLg)["']?\}?/;
const HAS_NAME = /aria-label=|aria-labelledby=/;

/** Where the button's own text is the name — nothing icon-only about it. */
const HAS_TEXT_CHILD = /leftIcon=|rightIcon=/;

/** JSX spacing, and the `{ }` a stripped comment leaves behind. */
const EMPTY_EXPRESSION = /\{\s*\}|\{\s*["'`]\s*["'`]\s*\}/g;

/**
 * The children of the opening tag at `index`, or null when self-closing. Nested
 * `<Button>`s are counted.
 */
function childrenOf(text, index, tag) {
  if (tag.endsWith("/>")) return "";

  const start = index + tag.length;
  let depth = 1;
  let cursor = start;

  while (depth > 0) {
    const open = text.indexOf("<Button", cursor);
    const close = text.indexOf("</Button>", cursor);
    if (close === -1) return null;
    if (open !== -1 && open < close) {
      depth++;
      cursor = open + 7;
      continue;
    }
    depth--;
    if (depth === 0) return text.slice(start, close);
    cursor = close + 9;
  }
  return null;
}

/**
 * Everything in `children` outside tag markup. Walked, not matched: a regex
 * stops at a `>` in an attribute or swallows a `<span>` up to the next `/>`.
 */
function textOutsideTags(children) {
  let out = "";
  let i = 0;

  while (i < children.length) {
    if (children[i] === "<") {
      const end = tagEnd(children, i);
      if (end === -1) return out + children.slice(i);
      i = end + 1;
      continue;
    }
    out += children[i];
    i++;
  }
  return out;
}

/** What is left once the words would have been: brackets and separators. */
const SCAFFOLDING = /[(){}[\],;]|\s+/g;

/** Beyond this the branch expansion gives up, and so does the rule. */
const MAX_ALTERNATIVES = 8;

/**
 * Whether the children amount to nothing a reader could hear. A ternary is
 * judged branch by branch, so an icon toggle is not mistaken for text. An
 * expression that cannot be expanded keeps the button out of the findings.
 */
function isIconOnly(children) {
  const bare = textOutsideTags(children).replace(EMPTY_EXPRESSION, "");
  const branches = classNameAlternatives(bare);
  if (branches.length >= MAX_ALTERNATIVES) return false;
  return branches.every((branch) => branch.replace(SCAFFOLDING, "") === "");
}

export default {
  name: "icon-button-unnamed",
  says:
    "An icon-only button carries no text, so without `aria-label` it is " +
    'announced as "button" and nothing else. `title` does not stand in for ' +
    "it: touch screens never show it and several readers ignore it.",
  advice:
    "Give the control an aria-label with the same words the tooltip uses.\n" +
    "When the button is disabled for a reason, put that reason in the label\n" +
    "and on the screen — a tooltip is invisible to a finger.",

  run(files) {
    const considered = new Set();
    const findings = [];

    for (const file of files) {
      const text = withoutComments(file.text);

      for (const { tag, index } of openingTags(text, "Button")) {
        const declaresIconSize = ICON_SIZES.test(tag);
        const children = childrenOf(text, index, tag);
        const iconOnly = children !== null && isIconOnly(children);

        if (!declaresIconSize && !iconOnly) continue;
        considered.add(file.path);

        if (HAS_NAME.test(tag)) continue;
        // A button declaring an icon size may still put text beside a
        // `leftIcon`; the content test needs no such guess.
        if (!iconOnly && HAS_TEXT_CHILD.test(tag)) continue;

        findings.push(`${file.path}:${lineAt(text, index)}`);
      }
    }

    return { considered: considered.size, findings: findings.sort() };
  },
};
