import { classNameOf, lineAt, withoutComments } from "./lib.mjs";

/**
 * `opacity-0` paired with a hover reveal, in any of its spellings —
 * `group-hover:`, a named group (`group-hover/name:`), or a bare `hover:`.
 */
const HIDDEN = /(?:^|[\s"'`])(?:[a-z]+:)*opacity-0(?:$|[\s"'`])/;
const HOVER_REVEAL =
  /(?:^|[\s"'`])(?:[a-z]+:)*(?:group-)?hover(?:\/[a-z-]+)?:opacity-(?!0\b)/;

/**
 * The rule asks for both: a focus reveal, for the keyboard, and `hoverable:` on
 * the hiding (`hoverable:md:opacity-0`), so touch screens show the control. A
 * breakpoint alone will not do: a tablet is as wide as a laptop.
 */
const FOCUS_REVEAL =
  /(?:^|[\s"'`])(?:[a-z]+:)*(?:group-)?focus(?:-within)?(?:\/[a-z-]+)?:opacity-(?!0\b)/;
const HIDDEN_WHERE_HOVERED =
  /(?:^|[\s"'`])hoverable:(?:[a-z]+:)*opacity-0(?:$|[\s"'`])/;

/** A tooltip is not a control: nothing focuses it and nothing taps it. */
const NOT_A_CONTROL = /pointer-events-none/;

export default {
  name: "hover-only-reveal",
  says:
    "A control revealed by `opacity-0` + a hover class is invisible to a " +
    "keyboard and, on a touch screen, to a finger — the first " +
    "signal that it exists arrives after the tap (UI_GUIDELINES §2.13c). " +
    "Three rows hid a destructive action this way: remove a member, delete " +
    "a notification, delete a file from object storage.",
  advice:
    "Pair the hiding with both guards, the way `RecipeCard` already does:\n" +
    "`hoverable:md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100`\n" +
    "— visible on a phone and a tablet, and back on focus with a mouse.",

  run(files) {
    const considered = files.filter((f) => /opacity-0/.test(f.text));
    const findings = [];

    for (const file of considered) {
      const text = withoutComments(file.text);
      // Tag by tag: both halves must sit on the same element.
      for (const m of text.matchAll(/<[A-Za-z][A-Za-z0-9.]*\b/g)) {
        const end = tagEndAt(text, m.index);
        if (end === -1) continue;
        const tag = text.slice(m.index, end + 1);
        const className = classNameOf(tag);
        if (!className) continue;
        if (!HIDDEN.test(className) || !HOVER_REVEAL.test(className)) continue;
        if (NOT_A_CONTROL.test(className)) continue;
        if (
          FOCUS_REVEAL.test(className) &&
          HIDDEN_WHERE_HOVERED.test(className)
        )
          continue;
        findings.push(`${file.path}:${lineAt(text, m.index)}`);
      }
    }

    return { considered: considered.length, findings };
  },
};

/**
 * The `>` closing the opening tag at `start`, quote- and brace-aware.
 * `openingTags` needs a component name; this pattern lands on any element.
 */
function tagEndAt(text, start) {
  let depth = 0;
  let quote = null;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];

    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (ch === ">" && depth === 0) return i;
  }
  return -1;
}
