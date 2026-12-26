#!/usr/bin/env node
/**
 * check-dialog-names.mjs
 *
 * Every dialog says what it is.
 *
 *   1. A `<Sheet>` (`role="dialog"`, `aria-modal`) carries `aria-label` or
 *      `aria-labelledby`; so does a `<PopoverPrimitive.Content>` unless it states
 *      another role. Radix `<DialogContent>` with `<DialogTitle>` is named by
 *      Radix and not scanned.
 *   2. An element in the fullscreen layer declares `role="dialog"`.
 *   3. A `role="dialog"` on a modal layer offers an exit: the component rendering
 *      it uses `<Sheet>` or a Radix dialog, or handles Escape itself. A comment
 *      or an unused import is not evidence.
 *
 * Modes:
 *   node check-dialog-names.mjs             # report and exit 1 on findings
 *   node check-dialog-names.mjs --quiet     # exit code only
 */
import { readFileSync, readdirSync } from "node:fs";
import { resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

// `import.meta.dirname` is the real directory under node and under vitest
// alike; the `import.meta.url` pathname is not (a URL on vitest's jsdom).
const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const SRC = resolve(ROOT, "src");

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

export function isScanned(rel) {
  if (!rel.endsWith(".tsx")) return false;
  if (/\.test\.tsx$/.test(rel)) return false;
  // The component itself: it is what *reads* the props.
  if (rel === "components/ui/Sheet.tsx") return false;
  return true;
}

/**
 * The opening `<Sheet …>` tags, brace-aware: `onClose={() => …}` holds a `>`.
 */
export function sheetTags(text) {
  return tagsMatching(text, /<Sheet(?=[\s/>])/g);
}

/**
 * The `<PopoverPrimitive.Content …>` tags: Radix gives them `role="dialog"`.
 */
export function popoverTags(text) {
  return tagsMatching(text, /<PopoverPrimitive\.Content(?=[\s/>])/g);
}

function tagsMatching(text, opener) {
  const tags = [];
  let match;
  while ((match = opener.exec(text)) !== null) {
    let depth = 0;
    let i = match.index;
    for (; i < text.length; i++) {
      const char = text[i];
      if (char === "{") depth++;
      else if (char === "}") depth--;
      else if (char === ">" && depth === 0) break;
    }
    tags.push(text.slice(match.index, i + 1));
  }
  return tags;
}

/**
 * The modal z-layers (UI_GUIDELINES §4.1), longest name first so `modal` does
 * not match inside `modal-nested`.
 */
export const MODAL_LAYERS = ["modal-nested", "fullscreen", "confirm", "modal"];

/**
 * Opening tags on a modal z-layer, with offsets, whether set by className
 * `z-[var(--z-modal)]` or by `style={{ zIndex }}` as `Sheet` does.
 */
function scanOverlayTags(text, layers = MODAL_LAYERS) {
  const pattern = [...layers].sort((a, b) => b.length - a.length).join("|");
  const marker = new RegExp(
    `className=[^]*z-\\[var\\(--z-(?:${pattern})\\)\\]` +
      `|style=[^]*zIndex\\s*:\\s*["'\`]var\\(--z-(?:${pattern})\\)["'\`]`,
  );
  const tags = [];
  // A tag name may carry dots — `<AlertDialogPrimitive.Overlay>` is the idiom
  // `ConfirmDialog` itself uses.
  const opener = /<[a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)*(?=[\s/>])/g;
  let match;
  while ((match = opener.exec(text)) !== null) {
    let depth = 0;
    let i = match.index;
    for (; i < text.length; i++) {
      const char = text[i];
      if (char === "{") depth++;
      else if (char === "}") depth--;
      else if (char === ">" && depth === 0) break;
    }
    const tag = text.slice(match.index, i + 1);
    // The layer has to sit on this very tag; a lookup table mapping tiers to
    // classes mentions the same string and is not an overlay.
    if (marker.test(tag) || numericLayer(tag, layers))
      tags.push({ index: match.index, tag });
  }
  return tags;
}

/**
 * Numeric layers (`z-50`, `zIndex: 400`), forbidden but present (`UomSelect`):
 * at or above MODAL_FLOOR they count; below it only when `fixed inset-0`. 400 or
 * more is fullscreen.
 */
const MODAL_FLOOR = 100;
const FULLSCREEN_FLOOR = 400;

function numericLayer(tag, layers) {
  const values = [
    ...[...tag.matchAll(/(?<![\w-])z-\[?(\d+)\]?(?![\w-])/g)].map((m) => +m[1]),
    ...[...tag.matchAll(/zIndex\s*:\s*(\d+)/g)].map((m) => +m[1]),
  ];
  const covers = /(?<![\w-])fixed(?![\w-])/.test(tag) && /inset-0/.test(tag);
  return values.some((value) => {
    if (value < MODAL_FLOOR && !covers) return false;
    const layer = value >= FULLSCREEN_FLOOR ? "fullscreen" : "modal";
    return layers.includes(layer);
  });
}

export function overlayLayerTags(text, layers = MODAL_LAYERS) {
  return scanOverlayTags(text, layers).map(({ tag }) => tag);
}

// `alertdialog` is a dialog: it covers the application and owes the same exit.
const DIALOG_ROLE = /role="(?:alert)?dialog"/;

export function undeclaredIn(rel, text) {
  return scanOverlayTags(text, ["fullscreen"])
    .filter(({ tag }) => !DIALOG_ROLE.test(tag))
    .map(() => rel);
}

/**
 * Evidence is read from the component rendering the overlay: the nearest
 * column-zero definition at or above the tag, up to the next one.
 */
const COMPONENT_START =
  /^(?:(?:export\s+)?(?:default\s+)?function\s+[A-Za-z0-9_]+|(?:export\s+)?(?:const|let|var)\s+[A-Za-z0-9_]+\s*=\s*(?:React\.)?(?:forwardRef|memo|function|\()|(?:export\s+)?class\s+[A-Za-z0-9_]+)/gm;

function componentAround(text, index) {
  const starts = [];
  COMPONENT_START.lastIndex = 0;
  let match;
  while ((match = COMPONENT_START.exec(text)) !== null)
    starts.push(match.index);

  let begin = 0;
  let end = text.length;
  for (const start of starts) {
    if (start <= index) begin = start;
    else {
      end = start;
      break;
    }
  }
  return text.slice(begin, end);
}

/** Comments are stripped: a comment about the key is not evidence. */
function withoutComments(text) {
  return text.replace(/\/\*[^]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

/**
 * Evidence that Escape closes a surface: the key handled here
 * (`e.key === "Escape"`, `onEscapeKeyDown`), or a `<Sheet>` / Radix dialog
 * element actually rendered. Deliberately literal, to avoid false findings.
 */
const ANSWERS_ESCAPE = [
  /\.key\s*(?:===|!==|==|!=)\s*["'`]Escape["'`]/,
  /["'`]Escape["'`]\s*(?:===|!==|==|!=)\s*[A-Za-z0-9_$.]*\.key/,
  /keyCode\s*(?:===|!==|==|!=)\s*27\b/,
  /onEscapeKeyDown/,
];
const RENDERS_SHEET = /<Sheet(?=[\s/>])/;
// Only the element that carries the key counts: `Content` listens for Escape,
// while `<AlertDialogFooter>` is a layout div that merely shares the prefix.
const RENDERS_RADIX_DIALOG =
  /<(?:[A-Za-z0-9_$]*Dialog[A-Za-z0-9_$]*\.Content|(?:Alert)?DialogContent)(?=[\s/>])/;

function answersEscapeIn(component) {
  const code = withoutComments(component);
  if (RENDERS_SHEET.test(code)) return true;
  if (RENDERS_RADIX_DIALOG.test(code)) return true;
  return ANSWERS_ESCAPE.some((pattern) => pattern.test(code));
}

/**
 * `role="dialog"` elements on a modal layer with no way out in their component.
 * Elements without a role are `undeclaredIn`'s business.
 */
export function undismissibleIn(rel, text) {
  return scanOverlayTags(text)
    .filter(({ tag }) => DIALOG_ROLE.test(tag))
    .filter(({ index }) => !answersEscapeIn(componentAround(text, index)))
    .map(() => rel);
}

export function unnamedIn(rel, text) {
  const named = (tag) => /aria-label(ledby)?[=\s]/.test(tag);
  // A popover that names another role (a menu, a listbox) is that thing, not
  // a dialog, and the role says what it is.
  const popovers = popoverTags(text).filter(
    (tag) => !named(tag) && !/\brole=/.test(tag),
  );
  return [...sheetTags(text).filter((tag) => !named(tag)), ...popovers].map(
    () => rel,
  );
}

function main() {
  const files = walk(SRC)
    .map((f) => relative(SRC, f).split("\\").join("/"))
    .filter(isScanned);

  const sources = new Map(
    files.map((rel) => [rel, readFileSync(resolve(SRC, rel), "utf8")]),
  );

  const findings = files.flatMap((rel) => unnamedIn(rel, sources.get(rel)));
  const undeclared = files.flatMap((rel) =>
    undeclaredIn(rel, sources.get(rel)),
  );
  const undismissible = files.flatMap((rel) =>
    undismissibleIn(rel, sources.get(rel)),
  );

  if (
    findings.length > 0 ||
    undeclared.length > 0 ||
    undismissible.length > 0
  ) {
    if (findings.length > 0) {
      console.error(
        `dialog-names: ${findings.length} dialog(s) with no name\n`,
      );
      for (const f of new Set(findings)) console.error(`  ${f}`);
      console.error(
        "\nGive the <Sheet> an aria-labelledby pointing at its heading, or an " +
          "aria-label where it has none.",
      );
    }
    if (undeclared.length > 0) {
      console.error(
        `\ndialog-names: ${undeclared.length} fullscreen overlay(s) with no role\n`,
      );
      for (const f of new Set(undeclared)) console.error(`  ${f}`);
      console.error(
        "\nA surface on the fullscreen layer covers the application: give it " +
          'role="dialog", aria-modal, a name, a focus trap and Escape — or ' +
          "render it through <Sheet>, which brings all five.",
      );
    }
    if (undismissible.length > 0) {
      console.error(
        `\ndialog-names: ${undismissible.length} modal dialog(s) that answer no key\n`,
      );
      for (const f of new Set(undismissible)) console.error(`  ${f}`);
      console.error(
        "\nA window that declares itself a dialog and stands over the " +
          "application has to leave on Escape — asking first, if there is " +
          "something to lose. Render it through <Sheet>, which brings the " +
          "key, the focus trap and the name with it, or listen for it in the " +
          "component that renders it.",
      );
    }
    process.exit(1);
  }

  if (!process.argv.includes("--quiet")) {
    console.log(
      `dialog-names: all ${files.length} file(s) declare and name their dialogs.`,
    );
  }
  process.exit(0);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
