import {
  classNameOf,
  lineAt,
  NAMED_SIZE,
  openingTags,
  withoutComments,
} from "./lib.mjs";

/** The one size a disclosure indicator is drawn at (UI_GUIDELINES §2.10). */
const INDICATOR_SIZE = 18;

/** The layer that owns control chrome — §2.0, "who owns which class". */
const DESIGN_SYSTEM = /^components\/ui\//;

/**
 * The heights §2.10 allows a control: the shared scale, the one compact
 * variant, and a `calc()` of them for a control whose border sits on a wrapper.
 */
const CONTROL_HEIGHT = new RegExp(
  `(?:min-)?h-(?:9|10|11|\\[calc\\(|${NAMED_SIZE})`,
);

/** How far back a chevron's own control can be. */
const LOOKBEHIND = 1200;

/** Things a disclosure indicator can hang off. */
const TRIGGER = /<(?:button|select)\b|<[A-Za-z.]*Trigger\b/g;

/**
 * The slice from the chevron's control down to the chevron, which must state a
 * height. Null when no control is in reach (a decorative chevron).
 */
function triggerBefore(text, index) {
  const from = Math.max(0, index - LOOKBEHIND);
  let last = null;
  for (const m of text.slice(from, index).matchAll(TRIGGER)) last = m;

  return last === null ? null : text.slice(from + last.index, index);
}

export default {
  name: "disclosure-indicator",
  says:
    "A control that opens something draws the platform's arrow, or draws " +
    "lucide's at a size of its own — so one form column shows two or three " +
    "different indicators. UI_GUIDELINES §2.10 gives them one: ChevronDown at " +
    `${INDICATOR_SIZE}, at the trailing edge, on a control of the shared ` +
    "height.",
  advice:
    "On a native <select>, add `appearance-none` and `pr-10` and draw the\n" +
    "chevron yourself — the control stays native, so a phone keeps opening\n" +
    "the system picker, but the indicator stops depending on the OS.\n" +
    "A section header that reads as a control takes the §2.10 height too.",

  run(files) {
    const considered = new Set();
    const findings = [];

    for (const file of files) {
      const text = withoutComments(file.text);

      // A bare `<select>` draws the OS arrow; no file may spell one.
      for (const { tag, index } of openingTags(text, "select")) {
        considered.add(file.path);
        if (!/\bappearance-none\b/.test(classNameOf(tag) ?? ""))
          findings.push(`${file.path}:${lineAt(text, index)}`);
      }

      // Size and control height are checked in the design system only: §2.10
      // is about form controls, not chevrons on cards or tree nodes.
      if (!DESIGN_SYSTEM.test(file.path)) continue;

      for (const { tag, index } of openingTags(text, "ChevronDown")) {
        considered.add(file.path);

        const size = tag.match(/size=\{(\d+)\}/)?.[1];
        if (Number(size) !== INDICATOR_SIZE) {
          findings.push(`${file.path}:${lineAt(text, index)}`);
          continue;
        }

        const trigger = triggerBefore(text, index);
        if (trigger && !CONTROL_HEIGHT.test(trigger))
          findings.push(`${file.path}:${lineAt(text, index)}`);
      }
    }

    return { considered: considered.size, findings };
  },
};
