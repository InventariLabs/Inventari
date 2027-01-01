import ts from "typescript";
import { lineAt } from "./lib.mjs";

/** What a finger presses, whatever it looks like. */
const PRESSED = new Set([
  "button",
  "a",
  "input",
  "select",
  "textarea",
  "label",
  "summary",
  "Button",
  "Link",
  "NavLink",
  "DateInput",
  "Input",
  "NativeSelect",
  "QuantityInput",
  "SearchableCombobox",
  "Select",
]);

const NUMBER = "(?:9|1[0-4])";
const BRACKET =
  "\\[(?:3[6-9]|4\\d|5[0-6])px\\]|\\[(?:2\\.[2-9]\\d*|3(?:\\.\\d+)?)rem\\]";
const SIZE = `(?:${NUMBER}(?!\\d|\\.)|${BRACKET})`;

// A step from `md` up is a mouse's density, which the scale leaves alone.
const DESKTOP_STEP = /(?:^|:)(?:md|lg|xl|2xl|3xl):/;
const HEIGHT = new RegExp(`^((?:[^\\s:]+:)*)-?((?:min-)?h|size)-(${SIZE})$`);

/** The highest a button or a field is drawn for a mouse, in px. */
const MOUSE_MOST = 40;
/** Above this it is a picture or a panel, not a control. */
const CONTROL_MOST = 64;
/** The names that are higher than that for a mouse. */
const TALL_NAMES = {
  control: 44,
  "control-sm": 44,
  touch: 44,
  "record-row": 56,
};
const ANY_HEIGHT =
  /^((?:(?:sm|md|lg|xl|2xl|3xl):)*)((?:min-)?h|size)-(\d+(?:\.\d+)?|\[[\d.]+(?:px|rem)\]|control(?:-sm)?|touch|record-row)$/;

function pxOf(size) {
  if (size in TALL_NAMES) return TALL_NAMES[size];
  const number = parseFloat(size.replace("[", ""));
  if (size.endsWith("px]")) return number;
  return number * (size.endsWith("rem]") ? 16 : 4);
}

/**
 * The heights that leave a control over 40px for a mouse: a step from `md` up,
 * or a number that no such step takes back. A name without a step is left: the
 * shared component may have the step.
 */
function tallForAMouse(classes) {
  const heights = classes
    .split(/\s+/)
    .map((token) => ANY_HEIGHT.exec(token))
    .filter(Boolean);
  const hasStep = heights.some(([, prefix]) => DESKTOP_STEP.test(prefix));
  return heights.filter(([, prefix, , size]) => {
    if (!DESKTOP_STEP.test(prefix) && (hasStep || size in TALL_NAMES))
      return false;
    const px = pxOf(size);
    return px > MOUSE_MOST && px <= CONTROL_MOST;
  });
}

function heightsIn(classes) {
  return classes
    .split(/\s+/)
    .map((token) => HEIGHT.exec(token))
    .filter((match) => match && !DESKTOP_STEP.test(match[1]));
}

/** `h-10 w-10` or `size-10`: a picture, an avatar, a spinner. */
function isSquare(classes, heights) {
  const tokens = new Set(classes.split(/\s+/));
  return heights.every(
    ([, prefix, property, size]) =>
      property === "size" ||
      (property === "h" && tokens.has(`${prefix}w-${size}`)),
  );
}

/**
 * The element whose `className` this text goes into, through a `cn()`, a branch
 * or a template, or null: a constant may be used on anything.
 */
function elementOf(node) {
  let up = node.parent;
  while (up && !ts.isStatement(up) && !ts.isJsxAttribute(up)) up = up.parent;
  if (!up || !ts.isJsxAttribute(up) || up.name.getText() !== "className")
    return null;
  return up.parent.parent;
}

function isPressed(element) {
  if (PRESSED.has(element.tagName.getText())) return true;
  return element.attributes.properties.some(
    (attribute) =>
      ts.isJsxAttribute(attribute) &&
      ["onClick", "role"].includes(attribute.name.getText()),
  );
}

/** Lines stacked in a tile: the height is theirs, not a button's. */
function isTile(element) {
  return element.attributes.properties.some(
    (attribute) =>
      ts.isJsxAttribute(attribute) &&
      attribute.name.getText() === "className" &&
      /\bflex-col\b/.test(attribute.getText()),
  );
}

/**
 * The heights a reader with a mouse would find too large. In a constant, and in
 * the shared components, which state the sizes, only a step says it is one.
 */
function tallControls(classes, element, shared) {
  const tall = tallForAMouse(classes);
  const steps = tall.filter(([, prefix]) => DESKTOP_STEP.test(prefix));
  if (!element) return isSquare(classes, steps) ? [] : steps;
  if (!isPressed(element) || isTile(element)) return [];
  return shared ? steps : tall;
}

function textOf(node) {
  if (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddleOrTemplateTail(node)
  )
    return node.text;
  return null;
}

export default {
  name: "control-height",
  corpus: "scripts",
  says:
    "A control's height written by hand stays behind when the phone's size " +
    "scale changes, so one button on the screen is larger than its neighbours. " +
    "With a mouse no button or field is over 40px.",
  advice:
    "Take the size from the shared component, or name it: `h-control` (a field,\n" +
    "a button), `h-control-sm` (a chip), `h-control-lg` (a bar at the foot of a\n" +
    "screen), `min-h-record-row` (a row of a record), `min-h-touch` (room for a\n" +
    "finger around something drawn smaller). Only `md:` and wider steps take a\n" +
    "number, of 40px (`md:h-10`) at most. A tile of stacked lines (`flex-col`)\n" +
    "is as high as its lines, and a square picture on an element nobody presses\n" +
    "is let through; for any other height that is no control, say why on the\n" +
    "line above:\n" +
    "`ui-patterns: allow control-height — <reason>`.",

  run(files) {
    const findings = [];
    let considered = 0;
    const candidate = /\b(?:h|size)-(?:\d|\[|control|touch|record-row)/;

    for (const { path, text } of files) {
      considered += 1;
      if (!candidate.test(text)) continue;

      const shared = path.startsWith("components/ui/");
      const lines = text.split("\n");
      const source = ts.createSourceFile(
        path,
        text,
        ts.ScriptTarget.Latest,
        true,
        path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
      );
      const visit = (node) => {
        const classes = textOf(node);
        if (classes !== null && candidate.test(classes)) {
          const element = elementOf(node);
          const numbers = shared ? [] : heightsIn(classes);
          const picture =
            element && !isPressed(element) && isSquare(classes, numbers);
          const found = new Set(
            [
              ...(picture ? [] : numbers),
              ...tallControls(classes, element, shared),
            ].map(([token]) => token),
          );
          const line = lineAt(text, node.getStart(source));
          const excused = /ui-patterns: allow control-height — [^\s*]/.test(
            lines.slice(Math.max(0, line - 4), line).join("\n"),
          );
          if (found.size > 0 && !excused)
            findings.push(`${path}:${line}  ${[...found].join(" ")}`);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }

    return { considered, findings };
  },
};
