#!/usr/bin/env node
/**
 * check-headline-figures.mjs
 *
 * A headline figure is drawn by `StatStrip`, or by `StatFigure` where it stands
 * alone, so its size is set in one place (UI_GUIDELINES §1.2). This fails on
 * one drawn by hand: text at the size of a figure in an element that is
 * neither a title nor a control.
 *
 *   1. `text-lg` and up, behind any prefix.
 *   2. `text-base` with `font-semibold` and `tabular-nums`, a smaller figure.
 *   3. A `text-` size on `StatFigure` itself.
 *
 * It reads every string in a component, wherever the class list is built; one
 * it cannot tie to an element counts as a finding. `EXCEPTIONS` names the
 * other large text of the product, each with its reason.
 *
 * It cannot see a figure inside an `h1`–`h6`, nor a size inherited from a
 * parent or handed in from another file.
 */
import { readFileSync, readdirSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const SRC = resolve(ROOT, "src");

const LARGE = /(?<![\w-])text-(?:lg|\d?xl)(?![\w-])/;
const BASE = /(?<![\w-])text-base(?![\w-])/;
const ANY_SIZE = /(?<![\w-])text-(?:xs|sm|base|lg|\d?xl|\[\d+px\])(?![\w-])/;

/** Titles, and controls whose text is what somebody types or presses. */
const TITLE_OR_CONTROL =
  /^(?:h[1-6]|Heading|\w*(?:Primitive\.)?Title|button|input|a|\w*(?:Button|Input|Link))$/;

/** The definition of the figure. */
const HOME = "components/ui/StatStrip.tsx";

/** Large text that is no headline figure: how many places in the file, and why. */
export const EXCEPTIONS = {
  "components/SettingsShell.tsx": [1, "the section's title in a phone's bar"],
  "components/public/PublicPage.tsx": [2, "the titles of a public page"],
  "components/ui/Card.tsx": [1, "CardTitle, a heading by its `as`"],
  "components/ui/EmojiPicker.tsx": [2, "an emoji"],
  "modules/equipment/components/inspections/RecordOutcomeNotes.tsx": [
    1,
    "the date of the next inspection, the value of a row",
  ],
  "modules/inventory/components/ScanCameraView.tsx": [
    1,
    "an instruction read at arm's length",
  ],
  "modules/inventory/components/items/ItemTableRow.tsx": [
    2,
    "the dash of an empty table cell",
  ],
  "modules/inventory/components/quick-add/ManualTab.tsx": [1, "an emoji"],
  "modules/inventory/components/quick-add/NoLocationsNotice.tsx": [
    1,
    "the notice's title",
  ],
  "modules/maker/components/CookForStockModal.tsx": [
    1,
    "the amount a field beside it works out, as tall as the field",
  ],
  "modules/maker/components/PricingCalculator.tsx": [1, "the sheet's title"],
  "modules/maker/components/ProductionCreateSheet.tsx": [
    1,
    "the sheet's title",
  ],
  "modules/maker/components/ProductionPreviewSheet.tsx": [
    1,
    "the sheet's title",
  ],
  "modules/maker/components/ProductionStockMovesTable.tsx": [
    1,
    "the arrow of a table row",
  ],
  "modules/nutrition/components/FoodAndHealthExtra.tsx": [
    1,
    "the Nutri-Score letter in its badge",
  ],
  "modules/onboarding/pages/OnboardingPage.tsx": [1, "the product's name"],
  "modules/printing/pages/LabelScanPage.tsx": [1, "the scanned code"],
  "modules/recipes/components/ServingsSelector.tsx": [
    1,
    "the value between a stepper's two buttons",
  ],
  "modules/recipes/components/StepCard.tsx": [
    2,
    "the cooking step and its timer, read across the kitchen",
  ],
  "modules/rentals/components/BookingAxis.tsx": [
    2,
    "the days a booking starts and ends, over its time line",
  ],
  "modules/rentals/components/PeriodCard.tsx": [1, "the dates of a booking"],
  "modules/shared/components/LineItemsEditor/LineItemsTotalsFooter.tsx": [
    2,
    "the net and the tax, the parts of the total under them",
  ],
  "modules/spaces/components/StorageWizard.tsx": [1, "the wizard's title"],
  "modules/warehouse/components/picking/WmsPickingSummary.tsx": [
    1,
    "the title that takes the focus when picking ends",
  ],
  "pages/AuthLayout.tsx": [2, "the product's name and motto beside sign-in"],
};

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.tsx$/.test(full) && !/\.test\.tsx$/.test(full)) out.push(full);
  }
  return out;
}

/** The tag a string is a class list of; null where it stands on none. */
function tagOf(node) {
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isJsxOpeningElement(at) || ts.isJsxSelfClosingElement(at)) {
      return at.tagName.getText();
    }
    // Past the element's own content the string is no attribute of it.
    if (ts.isJsxElement(at) || ts.isJsxFragment(at)) return null;
  }
  return null;
}

/** The figures drawn by hand in one file, as `{ line, tag, text }`. */
export function findingsIn(rel, text) {
  if (rel === HOME) return [];
  const source = ts.createSourceFile(
    rel,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const out = [];
  const visit = (node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      // A template is read whole: its size may stand past an interpolation.
      const classes = ts.isTemplateExpression(node)
        ? [node.head, ...node.templateSpans.map((s) => s.literal)]
            .map((part) => part.text)
            .join(" ")
        : node.text;
      const tag = tagOf(node);
      const figure =
        LARGE.test(classes) ||
        (BASE.test(classes) &&
          classes.includes("font-semibold") &&
          classes.includes("tabular-nums"));
      if (
        tag === "StatFigure"
          ? ANY_SIZE.test(classes)
          : figure && !(tag && TITLE_OR_CONTROL.test(tag))
      ) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart());
        out.push({ line: line + 1, tag: tag ?? "?", text: classes.trim() });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/** What is wrong in a file, its exceptions counted; empty when nothing is. */
export function problemsIn(rel, text) {
  const found = findingsIn(rel, text);
  const [allowed, reason] = EXCEPTIONS[rel] ?? [0, ""];
  if (found.length === allowed) return [];
  if (found.length < allowed) {
    return [
      `${rel}: ${found.length} of ${allowed} named exception(s) left (${reason}); lower the number in EXCEPTIONS.`,
    ];
  }
  return found.map(
    (f) =>
      `${rel}:${f.line}  <${f.tag}> ${f.text.slice(0, 90)}` +
      (allowed ? `  (${allowed} allowed here: ${reason})` : ""),
  );
}

function main() {
  const files = walk(SRC).map((f) => relative(SRC, f).split("\\").join("/"));
  const problems = files.flatMap((rel) =>
    problemsIn(rel, readFileSync(resolve(SRC, rel), "utf8")),
  );
  for (const rel of Object.keys(EXCEPTIONS)) {
    if (!files.includes(rel)) problems.push(`${rel}: excepted, but not there.`);
  }
  if (problems.length > 0) {
    console.error(`headline-figures: ${problems.length} finding(s)\n`);
    for (const problem of problems) console.error(`  ${problem}`);
    console.error(
      "\nA row of figures is a StatStrip and a figure that stands alone a StatFigure (UI_GUIDELINES §1.2).",
    );
    process.exit(1);
  }
  if (!process.argv.includes("--quiet")) {
    console.log(`headline-figures: ${files.length} file(s) draw none by hand.`);
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
