import {
  classNameAlternatives,
  classNameOf,
  lineAt,
  openingTags,
  withoutComments,
  withoutResponsive,
} from "./lib.mjs";

/**
 * A field nobody names: a label with no `htmlFor` and no control inside, or a
 * control with no label at all. The fix is usually the `label` prop of `Input`,
 * `Select`, `NativeSelect`, `Textarea` or `DateInput`.
 *
 * A name is: that `label` prop, `aria-label` / `aria-labelledby`, an enclosing
 * `<label>`, or an `htmlFor` in this file matching the id. Also kept out, as the
 * name may live elsewhere: a spread, and any `id` (field renderers take theirs
 * so the parent can label it). `display: none` in every alternative is out of
 * the accessibility tree, and raw hidden/submit/button/reset/image inputs need
 * no name.
 */

/** Controls that get their name from a label wrapped around them. */
const CONTROL =
  /<(input|select|textarea|Input|NativeSelect|Select|Textarea|Checkbox|DateInput|QuantityInput|SearchableCombobox|ProductCombobox)\b/;

const CONTROL_NAMES = [
  "input",
  "select",
  "textarea",
  "Input",
  "NativeSelect",
  "Select",
  "Textarea",
  "Checkbox",
  "DateInput",
  "QuantityInput",
  "SearchableCombobox",
  "ProductCombobox",
];

/** House components whose `label` prop renders a wired `<label>`. On a raw
 * element `label=` is an unknown attribute and names nothing. */
const LABEL_PROP_COMPONENTS = new Set(
  CONTROL_NAMES.filter((n) => n[0] === n[0].toUpperCase()),
);

/** Raw input types that carry their own name or hold nothing to name. */
const NAMELESS_RAW_TYPES = /\btype=["'](hidden|submit|button|reset|image)["']/;

/** A spread can carry `label`, `aria-label` or `id` in from the caller. */
const SPREAD = /\{\.\.\./;

/** `display: none` in every className alternative — out of the tree. */
function alwaysHidden(tag) {
  const className = classNameOf(tag);
  if (!className) return false;
  return classNameAlternatives(className).every((alt) =>
    /(?:^|\s)hidden(?:\s|$)/.test(withoutResponsive(alt)),
  );
}

export default {
  name: "label-without-field",
  says:
    "A `<label>` with no `htmlFor` and no control inside it names nothing — " +
    "and a control no label points at is announced without a name at all: " +
    "the field's purpose never reaches the accessibility tree, and clicking " +
    "the words focuses nothing.",
  advice:
    "Pass the text to the control's own `label` prop — Input, Select,\n" +
    "NativeSelect, Textarea and DateInput all render it with the id wired.\n" +
    "Where the layout puts the label beside the field rather than above it,\n" +
    "give the control an id and point `htmlFor` at it; a control whose\n" +
    "visible label belongs to a sibling (a filter on a control bar, a field\n" +
    "mirroring a slider) names itself with `aria-label` / `aria-labelledby`.\n" +
    "For a group of options with no single field to name, use ChoiceGroup,\n" +
    "which labels the group instead.",

  run(files) {
    const findings = [];

    for (const file of files) {
      const text = withoutComments(file.text);

      const labels = openingTags(text, "label").map(({ tag, index }) => ({
        tag,
        index,
        close: text.indexOf("</label>", index + tag.length),
      }));

      // First pass — a label that names nothing.
      for (const { tag, index, close } of labels) {
        if (tag.includes("htmlFor=")) continue;
        if (close === -1) continue;
        if (CONTROL.test(text.slice(index + tag.length, close))) continue;
        findings.push(`${file.path}:${lineAt(text, index)}`);
      }

      // Second pass — a control nothing names, in a file that may hold no
      // `<label>` element at all.
      const wrapped = (i) =>
        labels.some(
          ({ index, close }) => close !== -1 && i > index && i < close,
        );

      for (const control of CONTROL_NAMES) {
        for (const { tag, index } of openingTags(text, control)) {
          if (control === "input" && NAMELESS_RAW_TYPES.test(tag)) continue;
          if (SPREAD.test(tag)) continue;
          if (alwaysHidden(tag)) continue;
          if (tag.includes("aria-label=") || tag.includes("aria-labelledby="))
            continue;
          // ProductCombobox uses its placeholder as the accessible name when
          // no label is set.
          if (control === "ProductCombobox" && /\bplaceholder=/.test(tag))
            continue;
          if (LABEL_PROP_COMPONENTS.has(control) && /\blabel=/.test(tag))
            continue;
          if (wrapped(index)) continue;
          if (/\bid=/.test(tag)) continue;
          findings.push(`${file.path}:${lineAt(text, index)}`);
        }
      }
    }

    return { considered: files.length, findings: [...new Set(findings)] };
  },
};
