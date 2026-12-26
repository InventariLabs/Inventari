#!/usr/bin/env node
/**
 * check-empty-state.mjs
 *
 * UI_GUIDELINES §11.7 asks a page's empty state for a title and a separate
 * description; a call to action is the page's choice. `description` is optional
 * on `<EmptyState>`, so without this a page can fold it into the heading.
 *
 * Only pages: a compact empty state in a card, tab or modal may be one line.
 * Scanned: `modules/<module>/pages/**\/*Page.tsx` and the module's
 * `*EmptyState.tsx` helpers. Parsed, since a description can be a multi-line
 * expression; a spread does not count, as the description must be visible.
 *
 * Modes:
 *   node check-empty-state.mjs            # report, exit 1 on findings
 *   node check-empty-state.mjs --quiet    # exit code only
 */
import { readFileSync, readdirSync } from "node:fs";
import { resolve, relative, join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const QUIET = process.argv.includes("--quiet");

/** A module's page file, relative to `src/`. Panels and tabs are not pages. */
const PAGE = /^modules\/[^/]+\/pages\/.*Page\.tsx$/;

/**
 * An empty state extracted into its own component keeps the page's duty,
 * wherever in the module it sits.
 */
const EMPTY_STATE_HELPER = /^modules\/[^/]+\/(?:.*\/)?[^/]*EmptyState\.tsx$/;

export function isScanned(rel) {
  return (
    (PAGE.test(rel) || EMPTY_STATE_HELPER.test(rel)) &&
    !/\.test\.tsx$/.test(rel)
  );
}

export function findViolations(files) {
  const findings = [];
  for (const file of files) {
    if (!isScanned(file.path)) continue;
    const source = ts.createSourceFile(
      file.path,
      file.text,
      ts.ScriptTarget.Latest,
      /* setParentNodes */ false,
      ts.ScriptKind.TSX,
    );
    const lineOf = (node) =>
      source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    const visit = (node) => {
      const tag = ts.isJsxOpeningElement(node)
        ? node.tagName
        : ts.isJsxSelfClosingElement(node)
          ? node.tagName
          : null;
      if (tag && tag.getText(source) === "EmptyState") {
        const hasDescription = node.attributes.properties.some(
          (property) =>
            ts.isJsxAttribute(property) &&
            property.name.getText(source) === "description",
        );
        if (!hasDescription) {
          findings.push(
            `${file.path}:${lineOf(node)}: <EmptyState> without description`,
          );
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return findings.sort();
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

function runCli() {
  const SRC = resolve(ROOT, "src");
  const findings = findViolations(
    walk(SRC).map((file) => ({
      path: relative(SRC, file),
      text: readFileSync(file, "utf8"),
    })),
  );

  if (findings.length > 0) {
    if (!QUIET) {
      console.error(
        `empty-state: ${findings.length} page empty state(s) without a description:`,
      );
      for (const f of findings) console.error(`  ${f}`);
      console.error(
        "Give the page's empty state a description — UI_GUIDELINES §11.7 asks a page for a title and a description (panels and cards keep theirs optional).",
      );
    }
    process.exit(1);
  }

  if (!QUIET) {
    console.log(
      "empty-state: every page empty state carries a description (0 findings).",
    );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  runCli();
}
