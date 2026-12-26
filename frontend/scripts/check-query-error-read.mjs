#!/usr/bin/env node
/**
 * check-query-error-read.mjs
 *
 * A failed load must not read as an answer: `const { data = [] } = useThings()`
 * or `data?.total ?? 0` renders empty or zero when the request failed.
 *
 * A finding is a data value of `use<Something>(…)` (destructured, or read
 * through `q.data`) given an empty default while `isError`, `error`,
 * `isLoadingError` or `status` is never read in the same top-level declaration,
 * outside strings and other query patterns. An inline `useThings().data ?? []`
 * is always a finding.
 *
 * Also found:
 *   - A claim derived from the data (a comparison deciding an empty state, a
 *     disabled action, a count) whose JSX braces or attribute value name neither
 *     error nor loading. It is answered only by an `if (isError) return …` in
 *     the component's own body above it, or by sitting in the alternate branch
 *     of `isError ? … : <claim>`. A guard in a handler or effect, or a ternary
 *     elsewhere in the JSX, does not answer.
 *   - A component that models loading but not failure.
 *   - `isLoading` alone over a list kept from the previous request (`.pages`, or
 *     `placeholderData: keepPreviousData`).
 *
 * Modes:
 *   node check-query-error-read.mjs                    # report and exit 1
 *   node check-query-error-read.mjs --baseline         # only NEW findings fail
 *   node check-query-error-read.mjs --write-baseline   # snapshot current
 *   node check-query-error-read.mjs --quiet            # exit code only
 *
 * Baseline: frontend/scripts/query-error-read-baseline.json (one entry per file
 * and site). Keep it empty.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import { blankComments } from "./source-text.mjs";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const SRC = resolve(ROOT, "src");
const BASELINE_PATH = resolve(ROOT, "scripts/query-error-read-baseline.json");

const EMPTY_DEFAULT = String.raw`(?:\[\]|\{\}|0)(?![\w.])`;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

export function isScanned(rel) {
  if (!/\.tsx?$/.test(rel)) return false;
  if (/\.test\.tsx?$/.test(rel)) return false;
  if (/(^|\/)(test|__tests__|types)\//.test(rel)) return false;
  return true;
}

/** Text of a balanced `{…}` starting at the `{` at `open`; null when unclosed. */
function braced(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
  }
  return null;
}

/**
 * Which characters are code: false in comments, string and regex literals, JSX
 * text and template text; true in `${…}`. From the syntax tree, since a
 * character scan cannot tell a JSX apostrophe from a quote.
 */
function codeMask(text, rel) {
  const kind = /\.tsx$/.test(rel) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const tree = ts.createSourceFile(
    rel,
    text,
    ts.ScriptTarget.Latest,
    false,
    kind,
  );
  const mask = new Array(text.length).fill(true);
  const blank = (from, to) => mask.fill(false, from, to);
  const literal = new Set([
    ts.SyntaxKind.StringLiteral,
    ts.SyntaxKind.NoSubstitutionTemplateLiteral,
    ts.SyntaxKind.TemplateHead,
    ts.SyntaxKind.TemplateMiddle,
    ts.SyntaxKind.TemplateTail,
    ts.SyntaxKind.RegularExpressionLiteral,
    ts.SyntaxKind.JsxText,
  ]);
  const visit = (node) => {
    // Trivia before a node is whitespace and comments.
    blank(node.pos, node.getStart(tree));
    if (literal.has(node.kind)) blank(node.getStart(tree), node.end);
    else ts.forEachChild(node, visit);
  };
  visit(tree);
  blank(tree.endOfFileToken.pos, text.length);
  return mask;
}

/** Index of the `)` closing the `(` at `open`; -1 when unclosed. */
function closingParen(text, open, isCode) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (!isCode[i]) continue;
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

/** The name `data` is bound to in a destructuring body, and its default. */
function dataBinding(body) {
  const m = body.match(
    new RegExp(
      String.raw`(?:^|[,\s])data\s*(?::\s*(\w+))?\s*(=\s*${EMPTY_DEFAULT})?`,
    ),
  );
  if (!m) return null;
  return { alias: m[1] ?? "data", defaulted: Boolean(m[2]) };
}

/**
 * The top-level declaration holding `index` (prettier puts it at column 0), or
 * the whole file.
 */
function scopeOf(text, index) {
  const decl =
    /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s*\*?\s*(\w+)|const\s+(\w+)\s*(?::[^=\n]+)?=\s*(?:async\s+)?(?:\(|function\b|\w+\s*=>|(?:React\.)?(?:memo|forwardRef)\())/gm;
  let start = 0;
  let end = text.length;
  let name = "<module>";
  let m;
  while ((m = decl.exec(text)) !== null) {
    if (m.index <= index) {
      start = m.index;
      name = m[1] ?? m[2];
    } else {
      end = m.index;
      break;
    }
  }
  return { start, end, name };
}

/** Scope text with string literals and every query pattern blanked out. */
function readableScope(text, scope) {
  return text
    .slice(scope.start, scope.end)
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""')
    .replace(/`[^`]*`/g, (t) =>
      t.replace(/\$\{([^}]*)\}|[^$`]+|\$/g, (m, hole) =>
        hole === undefined ? "" : m,
      ),
    )
    .replace(
      /\bconst\s*\{[^;]*?\}\s*(?::[^=;]+)?=\s*(?:\(\s*)?use[A-Z]/g,
      "use",
    );
}

/**
 * Whether an error binding in the destructuring is used afterwards: naming
 * `isError` in the pattern is not reading it.
 */
function errorIsRead(body, rest) {
  const taken = body.replace(/\bdata\b\s*(?::\s*\w+)?/, "");
  const names = /\b(isError|error|isLoadingError|status)\b(?:\s*:\s*(\w+))?/g;
  for (const m of taken.matchAll(names)) {
    const local = m[2] ?? m[1];
    if (new RegExp(String.raw`(?<![.\w])${local}\b`).test(rest)) return true;
  }
  return false;
}

export function unreadErrorsIn(rel, source) {
  const text = blankComments(source);
  const out = [];
  const lineOf = (index) => text.slice(0, index).split("\n").length;

  const pattern = /\bconst\s*\{/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const open = match.index + match[0].length - 1;
    const body = braced(text, open);
    if (body === null) continue;
    const after = text.slice(open + body.length + 2);
    if (!/^\s*(?::[^=]+)?=\s*(?:\(\s*)?use[A-Z]\w*\s*[(<]/.test(after))
      continue;
    const data = dataBinding(body);
    if (!data) continue;
    const scope = scopeOf(text, match.index);
    if (errorIsRead(body, readableScope(text, scope))) continue;
    const alias = data.alias;
    const atUse = new RegExp(
      String.raw`\b${alias}\s*(?:\?\.[\w.?]+|\.[\w.]+)?\s*\?\?\s*${EMPTY_DEFAULT}`,
    ).test(text.slice(scope.start, scope.end));
    if (data.defaulted || atUse) {
      const hook = after.match(/use[A-Z]\w*/)[0];
      out.push({
        file: rel,
        line: lineOf(match.index),
        site: `${scope.name} :: ${hook} ${body.replace(/\s+/g, " ").trim()}`,
      });
    }
  }

  const whole = /\bconst\s+(\w+)\s*=\s*use[A-Z]\w*\s*[(<]/g;
  while ((match = whole.exec(text)) !== null) {
    const name = match[1];
    const scope = scopeOf(text, match.index);
    const scoped = readableScope(text, scope);
    const atUse = new RegExp(
      String.raw`\b${name}\.data\b[\w.?]*\s*\?\?\s*${EMPTY_DEFAULT}`,
    ).test(scoped);
    const reads = new RegExp(
      String.raw`\b${name}\.(isError|error|isLoadingError|status)\b`,
    ).test(scoped);
    if (atUse && !reads) {
      out.push({
        file: rel,
        line: lineOf(match.index),
        site: `${scope.name} :: ${name} = ${match[0].match(/use[A-Z]\w*/)[0]}`,
      });
    }
  }

  const isCode = codeMask(source, rel);
  const inline = /\buse[A-Z]\w*\s*(?:<[^>()]*>\s*)?\(/g;
  while ((match = inline.exec(source)) !== null) {
    if (!isCode[match.index]) continue;
    const close = closingParen(
      source,
      match.index + match[0].length - 1,
      isCode,
    );
    if (close === -1) continue;
    const read = new RegExp(
      String.raw`^\s*\.data\b(?:\??\.\w+)*\s*\?\?\s*${EMPTY_DEFAULT}`,
    );
    if (!read.test(text.slice(close + 1))) continue;
    const scope = scopeOf(text, match.index);
    out.push({
      file: rel,
      line: lineOf(match.index),
      site: `${scope.name} :: ${match[0].match(/use[A-Z]\w*/)[0]}().data`,
    });
  }
  return out;
}

/** The initializer expression starting at `from`, to its `;` or scope end. */
function initializerAt(slice, from) {
  let depth = 0;
  for (let i = from; i < slice.length; i++) {
    const char = slice[i];
    if (char === "(" || char === "[" || char === "{") depth++;
    else if (char === ")" || char === "]" || char === "}") {
      if (depth === 0) return slice.slice(from, i);
      depth--;
    } else if (char === ";" && depth === 0) {
      return slice.slice(from, i);
    }
  }
  return slice.slice(from);
}

/**
 * The identifier names a destructured pattern binds, and their locals.
 */
function boundNames(body) {
  const names = [];
  for (const part of body.split(",")) {
    const [left, alias] = part.split(":").map((piece) => piece.trim());
    const name = (alias ?? left).split("=")[0].trim();
    if (/^[A-Za-z_$][\w$]*$/.test(name)) names.push(name);
  }
  return names;
}

/**
 * Names whose value comes from the query (`const items = …data`), through their
 * own initializer only: a `useState` or mutation result beside a query is not
 * its data.
 */
function derivedNames(text, scope, seeds) {
  const derived = new Set(seeds);
  const slice = text.slice(scope.start, scope.end);
  const declaration =
    /(?:const|let)\s+(?:\{([^}]*)\}|\[([^\]]*)\]|([A-Za-z_$][\w$]*))\s*(?::[^=;\n]+)?=\s*/g;
  for (let pass = 0; pass < 3; pass++) {
    let grew = false;
    for (const match of slice.matchAll(declaration)) {
      const rhs = initializerAt(slice, match.index + match[0].length);
      const bound = boundNames(match[1] ?? match[2] ?? match[3] ?? "");
      if (bound.length === 0) continue;
      if (bound.some((name) => derived.has(name))) continue;
      const names = [...derived];
      if (names.some((name) => new RegExp(String.raw`\b${name}\b`).test(rhs))) {
        for (const name of bound) {
          derived.add(name);
          grew = true;
        }
      }
    }
    if (!grew) break;
  }
  return [...derived];
}

/** The JSX expression or attribute value around an offset. */
function renderedExpression(text, index) {
  let depth = 0;
  let start = -1;
  for (let i = index; i >= 0; i--) {
    const char = text[i];
    if (char === "}") depth++;
    else if (char === "{") {
      if (depth === 0) {
        start = i;
        break;
      }
      depth--;
    }
  }
  if (start === -1) return null;
  depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) {
      return text.slice(start, i + 1);
    }
  }
  return null;
}

const OUTCOME_FIELDS =
  "isError|error|isLoadingError|status|isLoading|isPending|isFetching|isPlaceholderData|failed";

/** `name` as a whole word in `text`; the names are identifiers. */
function mentions(text, name) {
  return new RegExp(String.raw`\b${name.replace(/\$/g, "\\$")}\b`).test(text);
}

/**
 * Whether `text` reads this read's outcome: a name in `reads.outcomes` or a
 * field of a query in `reads.queries`. Another request's flag (`save.isPending`)
 * does not count, nor does `isPending`.
 */
function readsFlag(text, reads) {
  if (reads.outcomes.some((name) => mentions(text, name))) return true;
  return reads.queries.some((name) =>
    new RegExp(
      String.raw`\b${name.replace(/\$/g, "\\$")}\s*\??\.\s*(?:${OUTCOME_FIELDS})\b`,
    ).test(text),
  );
}

/**
 * A test read positively: after `if (!isError) return <List />` the claim below
 * still renders on failure, so a negated flag answers for nothing.
 */
function readsOutcome(test, reads) {
  return readsFlag(test.replace(/!\s*[\w$]+(?:\.[\w$]+)*/g, ""), reads);
}

/** Whether a statement cannot complete: it returns or throws, itself or last. */
function alwaysExits(statement) {
  if (!statement) return false;
  if (ts.isReturnStatement(statement) || ts.isThrowStatement(statement)) {
    return true;
  }
  if (ts.isBlock(statement)) {
    return alwaysExits(statement.statements[statement.statements.length - 1]);
  }
  return false;
}

/** The deepest node of `tree` that holds `at`. */
function nodeAt(tree, at) {
  let node = tree;
  for (;;) {
    let next = null;
    ts.forEachChild(node, (child) => {
      if (child.getStart(tree) <= at && at < child.end) {
        next = child;
        return true;
      }
      return false;
    });
    if (!next) return node;
    node = next;
  }
}

/**
 * The function the scope declares, including inside `memo(…)` / `forwardRef(…)`.
 */
function scopeFunctionAt(tree, start) {
  for (const statement of tree.statements) {
    if (statement.getStart(tree) !== start) continue;
    if (ts.isFunctionDeclaration(statement)) return statement;
    if (!ts.isVariableStatement(statement)) return null;
    for (const declaration of statement.declarationList.declarations) {
      let init = declaration.initializer;
      if (init && ts.isCallExpression(init) && init.arguments.length > 0) {
        init = init.arguments[0];
      }
      if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
        return init;
      }
    }
    return null;
  }
  return null;
}

/** Whether `block` belongs to the component's own body, not a nested function. */
function ownedBy(block, scopeFunction) {
  if (!scopeFunction) return false;
  for (let node = block.parent; node; node = node.parent) {
    if (ts.isFunctionLike(node)) return node === scopeFunction;
  }
  return false;
}

/**
 * Whether `fn` is an event handler (a `handle…`/`on…` variable, also via
 * `useCallback`, or an `on…` attribute), run after a user act. An effect or a
 * render helper is not one: `setHeader(<Actions …/>)` draws what a failed read
 * left.
 */
function isEventHandler(fn) {
  let node = fn;
  const call = fn.parent;
  if (call && ts.isCallExpression(call) && call.arguments[0] === fn) {
    if (!/^(?:React\.)?useCallback$/.test(call.expression.getText())) {
      return false;
    }
    node = call;
  }
  const parent = node.parent;
  if (parent && ts.isVariableDeclaration(parent)) {
    return /^(?:handle|on)[A-Z]/.test(parent.name.getText());
  }
  return Boolean(
    parent &&
    ts.isJsxExpression(parent) &&
    parent.parent &&
    ts.isJsxAttribute(parent.parent) &&
    /^on[A-Z]/.test(parent.parent.name.getText()),
  );
}

/** Whether the claim at `at` sits in an event handler of the component. */
function inEventHandler(tree, scopeFunction, at) {
  for (let node = nodeAt(tree, at); node && node !== scopeFunction;) {
    if (ts.isFunctionLike(node) && isEventHandler(node)) return true;
    node = node.parent;
  }
  return false;
}

/**
 * Whether the claim at `at` cannot render before the read has answered: after an
 * `if (isError) return …` in the component's own body, or in the alternate
 * branch of `isError ? … : <claim>`. `{isError ? <QueryFailure /> : null}`
 * beside the claim does not count.
 */
function earlyOutcome(tree, scopeFunction, at, reads) {
  const leaf = nodeAt(tree, at);
  let node = leaf;
  while (node && node !== scopeFunction) {
    const parent = node.parent;
    if (!parent) break;
    if (ts.isConditionalExpression(parent)) {
      const alternate = parent.whenFalse;
      if (
        at >= alternate.getStart(tree) &&
        at < alternate.end &&
        readsOutcome(parent.condition.getText(tree), reads)
      ) {
        return true;
      }
    }
    if (ts.isBlock(parent) && ownedBy(parent, scopeFunction)) {
      for (const statement of parent.statements) {
        if (statement.end > at) break;
        if (
          ts.isIfStatement(statement) &&
          alwaysExits(statement.thenStatement) &&
          readsOutcome(statement.expression.getText(tree), reads)
        ) {
          return true;
        }
      }
    }
    node = parent;
  }
  return false;
}

/**
 * Findings for the claims `derived` makes in one scope. `reads` names the
 * outcome (see `readsFlag`); `answersEarly` says the component already answered
 * with it above the claim.
 */
function claimFindings(
  rel,
  text,
  scope,
  derived,
  reads,
  lineOf,
  answersEarly,
  bareData = null,
) {
  const out = [];
  if (derived.length === 0) return out;
  const names = derived.map((n) => n.replace(/\$/g, "\\$")).join("|");
  const claims = new RegExp(
    String.raw`\b(?:${names})\b\s*\.\s*length\b|\b(?:${names})\b\s*(?:>=?|<=?|===?|!==?)\s*0\b`,
    "g",
  );
  for (const claim of text.slice(scope.start, scope.end).matchAll(claims)) {
    const at = scope.start + claim.index;
    // `result.runs.length` beside a `runs` query reads another object's data.
    const owner = /([A-Za-z_$][\w$]*)\s*\??\.\s*$/.exec(
      text.slice(scope.start, at),
    );
    if (owner && !derived.includes(owner[1])) continue;
    const plain = claim[0].replace(/\s+/g, "");
    const comparison = !/\.length$/.test(plain);
    if (
      comparison &&
      !/(count|total|rows|items|list|records|entries|results)/i.test(plain)
    ) {
      continue;
    }
    const rendered = renderedExpression(text, at);
    const expression =
      rendered ??
      text
        .slice(Math.max(0, text.lastIndexOf("return", at)), at + 400)
        .split(";")[0];
    // With no default, unanswered data is `undefined`, and `undefined === 0` /
    // `<= 0` is false: no emptiness is claimed.
    if (
      comparison &&
      bareData !== null &&
      new RegExp(
        String.raw`^${bareData.replace(/\$/g, "\\$")}(?:===?|<=?)`,
      ).test(plain)
    ) {
      continue;
    }
    if (readsFlag(expression, reads)) continue;
    if (answersEarly(scope, at, reads)) continue;
    const before = text.slice(Math.max(0, at - 80), at);
    // Only claims deciding emptiness, a disabled action or a count in a
    // sentence; a plain `.length` in a header is not one.
    const decides =
      /(?:has|is|show)[A-Z]\w*=\{\s*[\w?.]*$/.test(before) ||
      /\bdisabled=\{\s*[^}]*$/.test(before) ||
      /<EmptyState\b/.test(expression) ||
      /\bcount\s*:/.test(expression);
    if (!decides) continue;
    out.push({
      file: rel,
      line: lineOf(at),
      site: `${scope.name} :: ${claim[0].replace(/\s+/g, "")}`,
    });
  }
  return out;
}

/** Claims about a query's data rendered with no outcome in the expression. */
export function unguardedClaimsIn(rel, source) {
  const text = blankComments(source);
  const out = [];
  const lineOf = (index) => text.slice(0, index).split("\n").length;
  // The syntax tree is built once, and only when a claim needs it: the text
  // scan narrows the file to the few places that ask a question about data.
  let tree = null;
  const scopes = new Map();
  const answersEarly = (scope, at, reads) => {
    tree ??= ts.createSourceFile(
      rel,
      text,
      ts.ScriptTarget.Latest,
      true,
      /\.tsx$/.test(rel) ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    if (!scopes.has(scope.start)) {
      scopes.set(scope.start, scopeFunctionAt(tree, scope.start));
    }
    return (
      inEventHandler(tree, scopes.get(scope.start), at) ||
      earlyOutcome(tree, scopes.get(scope.start), at, reads)
    );
  };
  const pattern = /\bconst\s*\{/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const open = match.index + match[0].length - 1;
    const body = braced(text, open);
    if (body === null) continue;
    const after = text.slice(open + body.length + 2);
    if (!/^\s*(?::[^=]+)?=\s*(?:\(\s*)?use[A-Z]\w*\s*[(<]/.test(after))
      continue;
    const data = dataBinding(body);
    if (!data) continue;
    const scope = scopeOf(text, match.index);
    const seeds = [
      data.alias,
      ...boundNames(body).filter((name) =>
        /Error|error|Loading|Pending|Fetching|status|Placeholder|Failed|failed|Failure|failure/.test(
          name,
        ),
      ),
    ];
    const outcomes = seeds.slice(1).filter((name) => name !== data.alias);
    out.push(
      ...claimFindings(
        rel,
        text,
        scope,
        derivedNames(text, scope, seeds),
        { outcomes, queries: [] },
        lineOf,
        answersEarly,
        data.defaulted ? null : data.alias,
      ),
    );
  }
  // The whole-query variable (`const listQuery = useItems(…)`) is the other
  // spelling, and the page then builds its count out of `listQuery.data`.
  const whole = /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*use[A-Z]\w*\s*[(<]/g;
  while ((match = whole.exec(text)) !== null) {
    const name = match[1];
    const scope = scopeOf(text, match.index);
    // A query only if its query fields are read: a virtualizer or router handle
    // is a hook too, and a `status` is often the record's own.
    const readsQuery = new RegExp(
      String.raw`\b${name}\.(?:data|error|refetch|isLoading|isLoadingError|isPending|isFetching|isPlaceholderData)\b`,
    ).test(text.slice(scope.start, scope.end));
    if (!readsQuery) continue;
    const derived = derivedNames(text, scope, [name]);
    out.push(
      ...claimFindings(
        rel,
        text,
        scope,
        derived,
        { outcomes: [], queries: [name] },
        lineOf,
        answersEarly,
      ),
    );
  }
  return out;
}

const LIST_PROP =
  /^(?:items|rows|list|entries|options|suggestions|records|results|plans|keys|locations|assets|tags|members|stages|lines|logs|events|things|data|values|children)$/i;
const LOADING_PROP = /^(?:isLoading|loading|isPending|isFetching)$/;
const FAILURE_PROP = /(?:isError|error|failed|failure)/i;

/**
 * Components that model a list's loading but not its failure, so a failed
 * request lands in the empty state. The parent usually holds the error.
 */
export function loadingWithoutFailureIn(rel, source) {
  if (!/\.tsx$/.test(rel)) return [];
  if (!/^modules\//.test(rel)) return [];
  const out = [];
  const kind = ts.ScriptKind.TSX;
  const tree = ts.createSourceFile(
    rel,
    source,
    ts.ScriptTarget.Latest,
    true,
    kind,
  );
  const lineOf = (node) =>
    tree.getLineAndCharacterOfPosition(node.getStart()).line + 1;

  const propTypes = new Map();
  const eachNode = (node, visit) => {
    visit(node);
    ts.forEachChild(node, (child) => eachNode(child, visit));
  };
  eachNode(tree, (node) => {
    if (ts.isInterfaceDeclaration(node) && node.name.text.endsWith("Props")) {
      for (const member of node.members) {
        if (
          ts.isPropertySignature(member) &&
          member.name &&
          ts.isIdentifier(member.name) &&
          member.type
        ) {
          propTypes.set(member.name.text, member.type.getText(tree));
        }
      }
    }
  });

  eachNode(tree, (node) => {
    const fn =
      ts.isFunctionDeclaration(node) &&
      node.name &&
      /^[A-Z]/.test(node.name.text)
        ? node
        : ts.isFunctionExpression(node) &&
            node.name &&
            /^[A-Z]/.test(node.name.text)
          ? node
          : null;
    if (!fn || !fn.parameters[0]) return;
    const parameter = fn.parameters[0];
    if (!ts.isObjectBindingPattern(parameter.name)) return;
    const props = parameter.name.elements
      .map((element) =>
        ts.isIdentifier(element.name) ? element.name.text : null,
      )
      .filter(Boolean);
    const loading = props.find((name) => LOADING_PROP.test(name));
    if (!loading) return;
    if (props.some((name) => FAILURE_PROP.test(name))) return;
    const lists = props.filter(
      (name) =>
        LIST_PROP.test(name) || /\[\]|Array</.test(propTypes.get(name) ?? ""),
    );
    if (lists.length === 0) return;
    const body = fn.body?.getText(tree) ?? "";
    for (const list of lists) {
      const claim = new RegExp(
        String.raw`(?:!\s*${list}\s*\.\s*length|\b${list}\s*\.\s*length\s*(?:===?|>=?)\s*0)`,
      );
      if (claim.test(body)) {
        out.push({
          file: rel,
          line: lineOf(fn),
          site: `${fn.name.text} :: ${list} with ${loading} but no failure prop`,
        });
        break;
      }
    }
  });
  return out;
}

/**
 * A screen guarding its empty state with `isLoading` alone over a list kept from
 * the last request (`.pages`, or `keepPreviousData`): `isLoading` is true only
 * before the first answer. `isFetching` and `isPlaceholderData` cover the later
 * ones.
 */
export function pagedEmptyIn(rel, source) {
  const text = blankComments(source);
  if (/\b(?:isPlaceholderData|isFetching)\b/.test(text)) return [];
  const keepsPrevious =
    /\bkeepPreviousData\b/.test(text) ||
    /\.pages\b/.test(text) ||
    /\bpages\s*\?/.test(text);
  if (!keepsPrevious) return [];
  const empty = /<EmptyState\b/.exec(text);
  if (!empty) return [];
  return [
    {
      file: rel,
      line: text.slice(0, empty.index).split("\n").length,
      site: `${scopeOf(text, empty.index).name} :: paged list empty state without isPlaceholderData`,
    },
  ];
}

function main() {
  const args = process.argv.slice(2);
  const quiet = args.includes("--quiet");
  const baselineMode = args.includes("--baseline");
  const writeBaseline = args.includes("--write-baseline");

  const files = walk(SRC)
    .map((f) => relative(SRC, f).split("\\").join("/"))
    .filter(isScanned);
  const findings = [
    ...new Map(
      files
        .flatMap((rel) => {
          const source = readFileSync(resolve(SRC, rel), "utf8");
          return [
            ...unreadErrorsIn(rel, source),
            ...unguardedClaimsIn(rel, source),
            ...loadingWithoutFailureIn(rel, source),
            ...pagedEmptyIn(rel, source),
          ];
        })
        .map((finding) => [`${finding.file} :: ${finding.site}`, finding]),
    ).values(),
  ];

  const keyOf = (finding) => `${finding.file} :: ${finding.site}`;

  if (writeBaseline) {
    const sites = {};
    for (const finding of findings) sites[keyOf(finding)] = 1;
    const body = {
      generatedBy: "node scripts/check-query-error-read.mjs --write-baseline",
      note:
        "Failed or still-loading reads rendered as answers. One entry per " +
        "file and site; a plain run fails on any entry the tree no longer " +
        "holds as well as on a new one, and --write-baseline is the only " +
        "writer.",
      sites,
    };
    writeFileSync(BASELINE_PATH, `${JSON.stringify(body, null, 2)}\n`);
    console.log(
      `query-error-read-baseline.json written: ${Object.keys(sites).length} ` +
        "site(s).",
    );
    process.exit(0);
  }

  const frozen = existsSync(BASELINE_PATH)
    ? JSON.parse(readFileSync(BASELINE_PATH, "utf8")).sites
    : {};
  const fresh = findings.filter((finding) => !frozen[keyOf(finding)]);
  const held = new Set(findings.map(keyOf));
  const paid = Object.keys(frozen).filter((key) => !held.has(key));

  const visible = baselineMode ? fresh : findings;
  if (visible.length > 0) {
    if (!quiet) {
      console.error(
        `\nquery-error-read: ${visible.length} failed or loading read ` +
          "rendered as an answer:\n",
      );
      for (const f of visible) {
        console.error(`  ${f.file}:${f.line} :: ${f.site}`);
      }
      console.error(
        "\nA query's empty default renders as an answer when the request " +
          "failed or is still loading. Read `isError` and `isLoading` and " +
          "show the failed or loading state instead of the empty one; a " +
          "child that draws the empty state takes the failure as a prop.",
      );
    }
    process.exit(1);
  }

  if (baselineMode && paid.length > 0) {
    if (!quiet) {
      console.error(
        `\nquery-error-read: ${paid.length} baselined site(s) are fixed — ` +
          "drop them with --write-baseline so the ratchet only turns down:\n",
      );
      for (const key of paid) console.error(`  ${key}`);
    }
    process.exit(1);
  }

  if (!quiet) {
    console.log(
      `query-error-read: ${files.length} file(s) scanned, ` +
        `${findings.length} finding(s)` +
        `${baselineMode ? ", all held by the baseline" : ""}.`,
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
