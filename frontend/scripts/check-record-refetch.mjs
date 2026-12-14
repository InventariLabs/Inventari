#!/usr/bin/env node
/**
 * check-record-refetch.mjs
 *
 * A failed refetch must not take a record off the screen.
 *
 * The query library keeps the data it has when a later read fails, and raises
 * `isError` and `error` beside it. A page that answers to those alone swaps the
 * record it is showing, and every form open over it, for an error message —
 * although nothing was lost but the last refresh. Typed corrections, counts and
 * notes went with it.
 *
 *     if (isError) return <QueryError … />;               // finding
 *     if (isError && !record) return <QueryError … />;    // fine
 *     if (isLoadingError) return <QueryError … />;        // fine: never read
 *     <StaleRecordNotice error={error} onRetry={…} />     // beside the record
 *
 * The rule reads record pages: a `.tsx` file that takes its record from the
 * address (`useParams`) or is named `*DetailPage.tsx`. In each component it
 * asks what a failed refetch does, that is: the read's failure is raised AND
 * its data is still there. A finding is an `if` that then returns other markup
 * than it would have, a ternary that then draws another branch, or a `&&` that
 * then hides what it drew. Failure and data are told apart by the names one
 * `use…()` call binds: `isError` and `error` (under any alias) are the failure,
 * every other name that is not a flag or a callback is its data. A `const`
 * built from them is followed.
 *
 * `<QueryResult>` draws the failure in place of its children whatever it has
 * cached, which suits a list and not a record page: one is a finding there.
 *
 * There is no baseline: ask for the data's absence beside the failure.
 *
 *   node scripts/check-record-refetch.mjs
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const SRC = resolve(ROOT, "src");

const FAILURE = /^(isError|isRefetchError|error)$/;
/** Names of a read that are neither its failure nor what it brought. */
const NOT_DATA = /^(is[A-Z]|has[A-Z]|refetch$|status$|fetchStatus$|failure)/;

const UNKNOWN = Symbol("unknown");

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /(?<!\.test)\.tsx$/.test(entry.name) ? [path] : [];
  });
}

const isHookCall = (node) =>
  node !== undefined &&
  ts.isCallExpression(node) &&
  ts.isIdentifier(node.expression) &&
  /^use[A-Z]/.test(node.expression.text);

/**
 * The reads a component binds and the constants it derives from them.
 * A read is `{ names: Map<local, property> }` for a destructured call, or
 * `{ object: local }` for `const query = use…()`.
 */
function bindingsOf(component) {
  const reads = [];
  const constants = new Map();
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const { name, initializer } = node;
      if (isHookCall(initializer)) {
        if (ts.isIdentifier(name)) reads.push({ object: name.text });
        if (ts.isObjectBindingPattern(name)) {
          const names = new Map();
          for (const element of name.elements) {
            if (!ts.isIdentifier(element.name)) continue;
            names.set(
              element.name.text,
              (element.propertyName ?? element.name).getText(),
            );
          }
          reads.push({ names });
        }
      } else if (ts.isIdentifier(name)) {
        constants.set(name.text, initializer);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(component);
  return { reads, constants };
}

/** What `node` says about `read`: "failure", "data" or nothing. */
function roleOf(node, read) {
  let property;
  if (read.names && ts.isIdentifier(node)) {
    property = read.names.get(node.text);
  } else if (
    read.object &&
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === read.object
  ) {
    property = node.name.text;
  }
  if (property === undefined) return undefined;
  // Raised only by a read that never brought anything.
  if (property === "isLoadingError") return "first-failure";
  if (FAILURE.test(property)) return "failure";
  return NOT_DATA.test(property) ? undefined : "data";
}

/**
 * The value of `node` — true, false or unknown — with the read's data present
 * and its failure raised or not. `seen.failure` notes that it was asked.
 */
function evaluate(node, context) {
  const { read, constants, failed, seen } = context;
  const role = roleOf(node, read);
  if (role === "failure") {
    seen.failure = true;
    return failed;
  }
  if (role === "data") return true;
  if (role === "first-failure") return false;
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) {
    return evaluate(node.expression, context);
  }
  if (ts.isIdentifier(node) && constants.has(node.text)) {
    const inner = new Map(constants);
    inner.delete(node.text);
    return evaluate(constants.get(node.text), { ...context, constants: inner });
  }
  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.ExclamationToken
  ) {
    const value = evaluate(node.operand, context);
    return value === UNKNOWN ? UNKNOWN : !value;
  }
  if (ts.isBinaryExpression(node)) return evaluateBinary(node, context);
  // A call or anything else: its answer is unknown, but a failure handed to it
  // still makes the whole expression one about the failure.
  ts.forEachChild(node, (child) => void evaluate(child, context));
  return UNKNOWN;
}

function evaluateBinary(node, context) {
  const left = evaluate(node.left, context);
  const right = evaluate(node.right, context);
  const operator = node.operatorToken.kind;
  if (operator === ts.SyntaxKind.AmpersandAmpersandToken) {
    if (left === false || right === false) return false;
    return left === true && right === true ? true : UNKNOWN;
  }
  if (operator === ts.SyntaxKind.QuestionQuestionToken) {
    return left === true || right === true ? true : UNKNOWN;
  }
  if (operator === ts.SyntaxKind.BarBarToken) {
    if (left === true || right === true) return true;
    return left === false && right === false ? false : UNKNOWN;
  }
  // `data === undefined`, `error != null`: present, or raised, is not nullish.
  const nullish =
    node.right.kind === ts.SyntaxKind.NullKeyword ||
    node.right.getText() === "undefined";
  if (nullish && (left === true || left === false)) {
    if (
      operator === ts.SyntaxKind.EqualsEqualsEqualsToken ||
      operator === ts.SyntaxKind.EqualsEqualsToken
    ) {
      return !left;
    }
    if (
      operator === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
      operator === ts.SyntaxKind.ExclamationEqualsToken
    ) {
      return left;
    }
  }
  return UNKNOWN;
}

const hasJsx = (node) =>
  ts.isJsxElement(node) ||
  ts.isJsxSelfClosingElement(node) ||
  ts.isJsxFragment(node) ||
  (ts.forEachChild(node, (child) => hasJsx(child) || undefined) ?? false);

const isNothing = (node) =>
  node.kind === ts.SyntaxKind.NullKeyword ||
  node.kind === ts.SyntaxKind.FalseKeyword ||
  node.getText() === "undefined";

/** Whether an `if` branch ends the render with something of its own. */
function returnsMarkup(statement) {
  if (ts.isReturnStatement(statement)) {
    const value = statement.expression;
    return value !== undefined && (isNothing(value) || hasJsx(value));
  }
  if (ts.isBlock(statement)) return statement.statements.some(returnsMarkup);
  return false;
}

/** The condition of a node that swaps what is drawn, with what it swaps on. */
function swapOf(node) {
  if (ts.isIfStatement(node) && returnsMarkup(node.thenStatement)) {
    return { condition: node.expression, on: "any" };
  }
  if (
    ts.isConditionalExpression(node) &&
    (hasJsx(node.whenTrue) || hasJsx(node.whenFalse))
  ) {
    // `failed ? <Notice /> : null` adds beside the record; it takes nothing.
    if (isNothing(node.whenFalse)) return undefined;
    return { condition: node.condition, on: "any" };
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
    hasJsx(node.right)
  ) {
    return { condition: node.left, on: "hide" };
  }
  return undefined;
}

/**
 * What must hold for `node` to be reached inside its component: the `if`s and
 * ternaries it sits under, each with the answer that leads to it.
 */
function guardsOf(node, component) {
  const guards = [];
  for (let at = node; at !== component && at.parent; at = at.parent) {
    const parent = at.parent;
    if (ts.isIfStatement(parent) && parent.expression !== at) {
      guards.push({
        test: parent.expression,
        expected: parent.thenStatement === at,
      });
    }
    if (ts.isConditionalExpression(parent) && parent.condition !== at) {
      guards.push({
        test: parent.condition,
        expected: parent.whenTrue === at,
      });
    }
  }
  return guards;
}

function takesTheRecord({ condition, on }, guards, read, constants) {
  const value = (node, failed, seen = {}) =>
    evaluate(node, { read, constants, failed, seen });
  /** false: not reached; true: reached; UNKNOWN: cannot be read here. */
  const reached = ({ test, expected }, failed) => {
    const answer = value(test, failed);
    return answer === UNKNOWN ? UNKNOWN : answer === expected;
  };
  if (guards.some((guard) => reached(guard, true) === false)) return false;
  // Reachable only once the read fails.
  const onlyFailing = guards.some((guard) => reached(guard, false) === false);
  const seen = { failure: false };
  const failing = value(condition, true, seen);
  const working = value(condition, false);
  if (on === "hide") {
    return seen.failure && failing === false && working !== false;
  }
  if (failing === false) return false;
  // Or the failure turns this condition, or is handed to a call whose answer
  // cannot be read here: the data's absence has to be asked for beside all
  // three.
  return (
    onlyFailing ||
    (seen.failure && (failing !== working || failing === UNKNOWN))
  );
}

/** The top-level functions of a file: its components. */
function componentsOf(source) {
  return source.statements.flatMap((statement) => {
    if (ts.isFunctionDeclaration(statement)) return [statement];
    if (!ts.isVariableStatement(statement)) return [];
    return [...statement.declarationList.declarations];
  });
}

export function findingsIn(text, path) {
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const findings = new Map();
  const lineOf = (node) =>
    source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const wrappers = (node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText() === "QueryResult"
    ) {
      findings.set(lineOf(node), "<QueryResult>");
    }
    ts.forEachChild(node, wrappers);
  };
  wrappers(source);
  for (const component of componentsOf(source)) {
    const { reads, constants } = bindingsOf(component);
    const visit = (node) => {
      const swap = swapOf(node);
      if (swap) {
        const guards = guardsOf(node, component);
        if (
          reads.some((read) => takesTheRecord(swap, guards, read, constants))
        ) {
          findings.set(
            lineOf(swap.condition),
            swap.condition.getText().replace(/\s+/g, " "),
          );
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(component);
  }
  return [...findings].map(([line, condition]) => ({ line, condition }));
}

export const isRecordPage = (path, text) =>
  path.endsWith("DetailPage.tsx") || /\buseParams\b/.test(text);

function main() {
  const findings = sourceFiles(SRC).flatMap((path) => {
    const text = readFileSync(path, "utf8");
    if (!isRecordPage(path, text)) return [];
    return findingsIn(text, path).map((finding) => ({
      ...finding,
      path: relative(ROOT, path),
    }));
  });

  if (findings.length > 0) {
    console.error(
      "A failed refetch takes the record off these screens. Ask for the data's" +
        " absence beside the failure (`isError && !record`) and say the copy may" +
        " be out of date with <StaleRecordNotice>:\n",
    );
    for (const { path, line, condition } of findings) {
      console.error(`  ${path}:${line}  ${condition}`);
    }
    process.exit(1);
  }
  console.log("No record page drops its record on a failed refetch.");
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
