import { classNameOf, lineAt, openingTags } from "./lib.mjs";

/** Controls that draw their own label above themselves. */
const FIELDS = [
  "Input",
  "Textarea",
  "Select",
  "NativeSelect",
  "DateInput",
  "SearchableCombobox",
  "ProductCombobox",
  "LocationCombobox",
  "UnitPriceInput",
  "QuantityInput",
  "UomSelect",
  "DateTimeField",
];

/** A row that puts fields side by side. */
const SIDE_BY_SIDE = /(?:^|\s)(?:[a-z0-9-]+:)?grid-cols-[2-4](?:\s|$)/;

/** Any explicit answer to "where in the row does a short child sit?". */
const ALIGNED =
  /(?:^|\s)(?:field-row|(?:[a-z0-9-]+:)?items-(?:start|center|baseline|stretch))(?:\s|$)/;

const GRID = /(?:^|\s)grid(?:\s|$)/;
const BOTTOMS = /(?:^|\s)(?:[a-z0-9-]+:)?items-end(?:\s|$)/;

/** How far past the opening tag a row's own children can reasonably reach. */
const ROW_SPAN = 2000;

/** Everything between a `<div>` opening tag and the `</div>` that closes it. */
function bodyOf(text, start) {
  const divs = /<div\b(?:[^>]|=>)*?(\/?)>|<\/div>/g;
  divs.lastIndex = start;
  let depth = 1;
  for (let match; (match = divs.exec(text)); ) {
    if (match[0] === "</div>") depth -= 1;
    else if (match[1] !== "/") depth += 1;
    if (depth === 0) return text.slice(start, match.index);
  }
  return text.slice(start);
}

const fieldsIn = (body) =>
  FIELDS.flatMap((field) => [...openingTags(body, field)]);

export default {
  name: "field-row-baseline",
  says:
    "Fields side by side that do not line up: tops put a field under a label " +
    "of two lines below its neighbour, and bottoms (`items-end`) do the same " +
    "to the neighbour of a field with a hint or an error under it.",
  advice:
    "Give the row `field-row`: it lines the fields up by their bottoms and\n" +
    "switches to their tops while one of them has a note under it. A hint\n" +
    "written by hand carries `data-field-note`; the field components mark\n" +
    "their own.",

  run(files) {
    const considered = new Set();
    const findings = [];

    for (const file of files) {
      const divs = [...openingTags(file.text, "div")];

      for (const { tag, index } of divs) {
        const classes = classNameOf(tag) ?? "";
        if (!GRID.test(classes) || !BOTTOMS.test(classes)) continue;
        considered.add(file.path);
        if (fieldsIn(bodyOf(file.text, index + tag.length)).length === 0)
          continue;
        findings.push(`${file.path}:${lineAt(file.text, index)}`);
      }

      const rows = divs.filter(({ tag }) =>
        SIDE_BY_SIDE.test(classNameOf(tag) ?? ""),
      );
      if (rows.length === 0) continue;
      considered.add(file.path);

      for (const [position, { tag, index }] of rows.entries()) {
        const classes = classNameOf(tag) ?? "";
        if (ALIGNED.test(classes) || BOTTOMS.test(classes)) continue;

        // The row's own children end where the next row begins — a nested
        // grid belongs to itself, not to the one around it.
        const next = rows[position + 1];
        const end = Math.min(
          next ? next.index : file.text.length,
          index + ROW_SPAN,
        );
        const body = file.text.slice(index + tag.length, end);

        const labelled = fieldsIn(body).filter(({ tag: fieldTag }) =>
          /\slabel[=\s]/.test(fieldTag),
        );

        if (labelled.length < 2) continue;
        findings.push(`${file.path}:${lineAt(file.text, index)}`);
      }
    }

    return { considered: considered.size, findings };
  },
};
