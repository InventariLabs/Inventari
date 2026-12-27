import { classNameOf, lineAt, openingTags, withoutComments } from "./lib.mjs";

/**
 * Class tokens that settle a `<label>`'s display: `block` (wanted), or a flex
 * row, hidden or out-of-flow label, none of which is the mistake.
 */
const SETTLES_DISPLAY =
  /\b(block|flex|inline-flex|inline-block|grid|inline-grid|hidden|sr-only|absolute|fixed|contents|table-cell)\b/;

/**
 * The classes behind `className={fieldLabel}`. Same-file `const NAME = "…"`
 * only.
 */
function resolveConstant(text, name) {
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) return null;

  const declaration = new RegExp(
    `\\bconst\\s+${name}\\s*(?::[^=]+)?=\\s*\\n?\\s*"([^"]*)"`,
  );
  return text.match(declaration)?.[1] ?? null;
}

/**
 * The one imported label constant that is resolved: controls with their own
 * layout are told to import it. Read from its file, so dropping `block` there
 * reports every caller.
 */
const SHARED_LABEL_CLASS = "FIELD_LABEL_CLASS";
const SHARED_LABEL_REFERENCE = new RegExp(`\\b${SHARED_LABEL_CLASS}\\b`);

function sharedLabelClasses(files) {
  for (const file of files) {
    if (!file.path.endsWith("components/ui/fieldLabel.tsx")) continue;
    return resolveConstant(file.text, SHARED_LABEL_CLASS);
  }
  return null;
}

export default {
  name: "label-line-box",
  says:
    "A `<label>` with no display class is inline, so it sits in a line box " +
    "sized by the wrapper's inherited line-height rather than by the text — " +
    "about 8px taller than the label the shared controls render. In a grid " +
    "row the hand-labelled field ends up that much lower than the DateInput " +
    "or Select beside it, and nothing in the markup says why.",
  advice:
    "Pass the text to the control instead: `Input`, `Textarea`, `Select`,\n" +
    "`NativeSelect`, `DateInput` and `SearchableCombobox` all take a `label`\n" +
    "prop that puts it in the same wrapper, wires `htmlFor`, and keeps the\n" +
    "label-to-field gap identical everywhere. Where the control is not one of\n" +
    "those, add `block` to the label.",

  run(files) {
    const considered = new Set();
    const findings = [];
    const shared = sharedLabelClasses(files);

    for (const file of files) {
      const text = withoutComments(file.text);

      for (const { tag, index } of openingTags(text, "label")) {
        considered.add(file.path);

        const className = classNameOf(tag);
        const name = className?.trim();
        const classes = className
          ? (resolveConstant(text, name) ??
            className.replace(SHARED_LABEL_REFERENCE, shared ?? "$&"))
          : null;
        if (classes && SETTLES_DISPLAY.test(classes)) continue;

        findings.push(`${file.path}:${lineAt(text, index)}`);
      }
    }

    return { considered: considered.size, findings };
  },
};
