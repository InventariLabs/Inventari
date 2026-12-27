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
]);

const NUMBER = "(?:9|1[0-4])";
const BRACKET =
  "\\[(?:3[6-9]|4\\d|5[0-6])px\\]|\\[(?:2\\.[2-9]\\d*|3(?:\\.\\d+)?)rem\\]";
const SIZE = `(?:${NUMBER}(?!\\d|\\.)|${BRACKET})`;

// A step from `md` up is a mouse's density, which the scale leaves alone.
const DESKTOP_STEP = /(?:^|:)(?:md|lg|xl|2xl|3xl):/;
const HEIGHT = new RegExp(`^((?:[^\\s:]+:)*)-?((?:min-)?h|size)-(${SIZE})$`);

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
    "scale changes, so one button on the screen is larger than its neighbours.",
  advice:
    "Take the size from the shared component, or name it: `h-control` (a field,\n" +
    "a button), `h-control-sm` (a chip), `h-control-lg` (a bar at the foot of a\n" +
    "screen), `min-h-record-row` (a row of a record), `min-h-touch` (room for a\n" +
    "finger around something drawn smaller). Only `md:` and wider steps take a\n" +
    "number. A square picture on an element nobody presses is let through; for\n" +
    "any other height that is no control, say why on the line above:\n" +
    "`ui-patterns: allow control-height — <reason>`.",

  run(files) {
    const findings = [];
    let considered = 0;
    const candidate = new RegExp(`(?:\\bh|\\bsize)-${SIZE}`);

    for (const { path, text } of files) {
      if (path.startsWith("components/ui/")) continue;
      considered += 1;
      if (!candidate.test(text)) continue;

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
        const heights = classes === null ? [] : heightsIn(classes);
        if (heights.length > 0) {
          const element = elementOf(node);
          const picture =
            element && !isPressed(element) && isSquare(classes, heights);
          const line = lineAt(text, node.getStart(source));
          const excused = /ui-patterns: allow control-height — [^\s*]/.test(
            lines.slice(Math.max(0, line - 4), line).join("\n"),
          );
          if (!picture && !excused)
            findings.push(
              `${path}:${line}  ${heights.map(([token]) => token).join(" ")}`,
            );
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }

    return { considered, findings };
  },
};
