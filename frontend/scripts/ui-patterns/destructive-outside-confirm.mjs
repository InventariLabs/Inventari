import { lineAt, openingTags } from "./lib.mjs";

/** The component whose whole job is to ask before destroying something. */
const CONFIRMATION_FILES = /(?:ConfirmDialog|ConfirmationDialog)\.tsx$/;

const FILLED_DESTRUCTIVE = /variant="(?:destructive|danger)"/;

/**
 * Some filled red buttons are right (an in-place confirmation step, a remove
 * chip on a photo). The reason lives at the call site and must be a sentence:
 *
 *   {\/* ui-pattern: filled-destructive — this is the confirmation step, the
 *       reason field beside it is what makes it one *\/}
 */
const EXCEPTION = /ui-pattern:\s*filled-destructive\s*[—-]?\s*([^*}]+)/;
const MIN_REASON_WORDS = 5;
const LOOKBEHIND = 500;

export default {
  name: "destructive-outside-confirm",
  says:
    "A filled red button outside a confirmation dialog outweighs the row it " +
    "sits in: the eye lands on Delete before the name of the thing being " +
    "deleted — UI_GUIDELINES §2.13a reserves the filled variants for the " +
    "screen where destroying is the whole point.",
  advice:
    'In a row or a toolbar use variant="ghostDanger": the label carries the\n' +
    "warning at rest rather than on hover, which a touch screen never sends.\n" +
    "Keep the filled variant for the confirmation dialog's own action.",

  run(files) {
    const considered = new Set();
    const findings = [];

    for (const file of files) {
      if (CONFIRMATION_FILES.test(file.path)) continue;

      // `<Button>` only: `<ConfirmDialog variant="danger">` is the rule's own
      // exception and `<Badge variant="danger">` cannot be pressed.
      for (const { tag, index } of openingTags(file.text, "Button")) {
        if (!FILLED_DESTRUCTIVE.test(tag)) continue;

        considered.add(file.path);

        const before = file.text.slice(Math.max(0, index - LOOKBEHIND), index);
        const reason = before.match(EXCEPTION)?.[1] ?? "";
        if (
          reason.trim().split(/\s+/).filter(Boolean).length >= MIN_REASON_WORDS
        )
          continue;

        findings.push(`${file.path}:${lineAt(file.text, index)}`);
      }
    }

    return { considered: considered.size, findings };
  },
};
