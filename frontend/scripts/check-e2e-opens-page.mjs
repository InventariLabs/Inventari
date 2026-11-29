#!/usr/bin/env node
/**
 * check-e2e-opens-page.mjs
 *
 * The browser run is the slowest gate. A test in it that never opens a page is
 * an HTTP test paying for a browser it does not use, and it usually repeats
 * what a backend test checks in milliseconds. This refuses a new one.
 *
 * A test opens a page when its body, or a `beforeEach` around it, uses one of
 * the fixtures that drive a browser (`page`, `context`, `browser`, `camera`),
 * or a page kept from `newPage()`. Taking the fixture without using it does not
 * count, and neither does `page.request`, which sends HTTP and shows nothing.
 * A test that opens a page only to satisfy this rule is for the reviewer to
 * catch.
 *
 * The tests that open no page on purpose stand in
 * `e2e-no-page-register.json`, each with its reason. The register only
 * shrinks: it holds at most `limit` entries, and an entry whose test is gone
 * or now opens a page fails until `--write-baseline` drops it and lowers the
 * limit. The writer never adds an entry.
 *
 * Modes:
 *   node check-e2e-opens-page.mjs                  # exit 1 on a finding
 *   node check-e2e-opens-page.mjs --write-baseline # drop the entries no longer needed
 */
import { readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";

import ts from "typescript";

import { parse, walk } from "./test-count-ratchet.mjs";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const E2E = resolve(ROOT, "tests/e2e");
const REGISTER = resolve(ROOT, "scripts/e2e-no-page-register.json");

/** The fixtures that drive a browser; `camera` wraps the test's page. */
const PAGE_FIXTURES = new Set(["page", "context", "browser", "camera"]);
const TEST_MODIFIERS = new Set(["only", "skip", "fixme", "fail"]);

const isFunction = (node) =>
  node !== undefined &&
  (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
/** A title written out or held in a name; a skip condition is a function. */
const isTitle = (node) => node !== undefined && !isFunction(node);

/** Each node under `root`, `root` first. */
function descend(root, visit) {
  visit(root);
  ts.forEachChild(root, (child) => descend(child, visit));
}

/** The names that are Playwright's `test` in this file, extensions included. */
function testObjects(file) {
  const names = new Set();
  descend(file, (node) => {
    if (ts.isImportSpecifier(node)) {
      if ((node.propertyName ?? node.name).text === "test")
        names.add(node.name.text);
    } else if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      ts.isCallExpression(node.initializer)
    ) {
      const callee = node.initializer.expression;
      if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === "extend" &&
        names.has(callee.expression.getText(file))
      )
        names.add(node.name.getText(file));
    }
  });
  return names;
}

/** `test.describe.serial` → `["test", "describe", "serial"]`. */
function calleePath(node) {
  if (ts.isIdentifier(node)) return [node.text];
  if (!ts.isPropertyAccessExpression(node)) return [];
  const head = calleePath(node.expression);
  return head.length ? [...head, node.name.text] : [];
}

/** The variables that keep a page someone opened by hand. */
function keptPages(file) {
  const names = new Set();
  descend(file, (node) => {
    const [target, value] = ts.isVariableDeclaration(node)
      ? [node.name, node.initializer]
      : ts.isBinaryExpression(node) &&
          node.operatorToken.kind === ts.SyntaxKind.EqualsToken
        ? [node.left, node.right]
        : [];
    if (!target || !value || !ts.isIdentifier(target)) return;
    const call = ts.isAwaitExpression(value) ? value.expression : value;
    if (
      ts.isCallExpression(call) &&
      calleePath(call.expression).at(-1) === "newPage"
    )
      names.add(target.text);
  });
  return names;
}

/** Whether `node` reads a value, rather than naming a property or binding it. */
function isUse(node) {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent))
    return parent.expression === node && parent.name.text !== "request";
  if (ts.isPropertyAssignment(parent)) return parent.initializer === node;
  if (ts.isBindingElement(parent)) return parent.initializer === node;
  if (ts.isVariableDeclaration(parent)) return parent.initializer === node;
  return true;
}

/** Whether a test or hook callback drives a browser. */
function usesPage(callback, kept) {
  const names = new Set(kept);
  const [fixtures] = callback.parameters;
  let whole = null;
  if (fixtures && ts.isObjectBindingPattern(fixtures.name)) {
    for (const { name, propertyName } of fixtures.name.elements)
      if (
        ts.isIdentifier(name) &&
        PAGE_FIXTURES.has((propertyName ?? name).getText())
      )
        names.add(name.text);
  } else if (fixtures && ts.isIdentifier(fixtures.name)) {
    whole = fixtures.name.text;
  }
  let used = false;
  descend(callback.body, (node) => {
    if (!ts.isIdentifier(node)) return;
    if (names.has(node.text) && isUse(node)) used = true;
    const parent = node.parent;
    if (
      node.text === whole &&
      ts.isPropertyAccessExpression(parent) &&
      PAGE_FIXTURES.has(parent.name.text)
    )
      used = true;
  });
  return used;
}

/** The tests of one file that never open a page, by their full title. */
export function testsWithoutPage(source, fileName) {
  // Parents are needed to tell a use of `page` from a property of that name.
  const file = parse(source, fileName, { parents: true });
  const tests = testObjects(file);
  const kept = keptPages(file);
  const found = [];

  const block = (body, titles, opened) => {
    const statements = ts.isBlock(body) ? body.statements : body;
    const calls = [];
    const collect = (node) => {
      if (
        ts.isCallExpression(node) &&
        tests.has(calleePath(node.expression)[0])
      )
        calls.push(node);
      else ts.forEachChild(node, collect);
    };
    statements.forEach(collect);

    // A hook covers its whole block, wherever in it the hook is written.
    const covered =
      opened ||
      calls.some((call) => {
        const [, hook] = calleePath(call.expression);
        const callback = call.arguments.at(-1);
        return (
          hook === "beforeEach" &&
          isFunction(callback) &&
          usesPage(callback, kept)
        );
      });

    for (const call of calls) {
      const [, first, ...rest] = calleePath(call.expression);
      const [title] = call.arguments;
      const callback = call.arguments.at(-1);
      if (!isFunction(callback)) continue;
      if (first === "describe") {
        const named = isTitle(title) ? [...titles, text(title)] : titles;
        block(callback.body, named, covered);
      } else if (
        (first === undefined || TEST_MODIFIERS.has(first)) &&
        rest.length === 0 &&
        isTitle(title)
      ) {
        if (!covered && !usesPage(callback, kept))
          found.push([...titles, text(title)].join(" › "));
      }
    }
  };
  const text = (title) => {
    if (ts.isStringLiteralLike(title)) return title.text;
    const written = title.getText(file);
    return ts.isTemplateExpression(title) ? written.slice(1, -1) : written;
  };

  block(file.statements, [], false);
  return found;
}

/**
 * What fails the gate. `found` lists the page-less tests of the tree as
 * `{ file, title }`.
 */
export function check(found, { limit, entries }) {
  const key = ({ file, title }) => `${file} › ${title}`;
  const registered = new Set(entries.map(key));
  const present = new Set(found.map(key));
  return [
    ...found
      .filter((test) => !registered.has(key(test)))
      .map(
        (test) =>
          `${key(test)}: opens no page — check an HTTP rule in the backend suite, or open the screen it is about`,
      ),
    ...entries
      .filter((entry) => !String(entry.reason ?? "").trim())
      .map((entry) => `${key(entry)}: registered without a reason`),
    ...entries
      .filter((entry) => !present.has(key(entry)))
      .map(
        (entry) =>
          `${key(entry)}: registered, but no such test opens no page — run with --write-baseline`,
      ),
    ...(entries.length > limit
      ? [
          `the register holds ${entries.length} tests, ${limit} allowed: it only shrinks`,
        ]
      : []),
  ];
}

/** The register without what the tree no longer needs; nothing is added. */
export function shrink(found, { limit, entries }) {
  const present = new Set(found.map((t) => `${t.file} › ${t.title}`));
  const kept = entries.filter((e) => present.has(`${e.file} › ${e.title}`));
  return { limit: Math.min(limit, kept.length), entries: kept };
}

function main(argv) {
  const found = walk(E2E)
    // A helper may declare tests for the specs that call it.
    .filter((full) => /\.tsx?$/.test(full))
    .sort()
    .flatMap((full) => {
      const file = relative(ROOT, full);
      return testsWithoutPage(readFileSync(full, "utf8"), file).map(
        (title) => ({ file, title }),
      );
    });
  let register = JSON.parse(readFileSync(REGISTER, "utf8"));

  if (argv.includes("--write-baseline")) {
    register = shrink(found, register);
    writeFileSync(REGISTER, JSON.stringify(register, null, 2) + "\n");
    console.log(`page-less E2E register written: ${register.entries.length}`);
  }

  const failures = check(found, register);
  for (const failure of failures) console.error(failure);
  return failures.length > 0 ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  process.exit(main(process.argv.slice(2)));
}
