#!/usr/bin/env node
/**
 * check-dialog-close-on-refusal.mjs
 *
 * A dialog that closes before the server accepts takes the typed answer with it.
 *
 * Within one handler: a surface is closed by `onClose()`, `close()`,
 * `dismiss()`, or a setter ending in `Open`, `Dialog`, `Modal`, `Sheet`,
 * `Confirm`, `Asking`, `Visible`, `Shown`, `Picker` or `Panel` given `false`,
 * `null` or `{ type: "none" }`. A write is `.mutate(…)`, `.mutateAsync(…)` or a
 * callback such as `onSave`, `onConfirm`, `onSubmit` (never `onClose`,
 * `onCancel`, `onDismiss`, `onOpen`).
 *
 * A close passes after an awaited mutation, in `onSuccess` or in `.then`. It is
 * a finding before the mutation, after an un-awaited one, or in `onSettled`,
 * `finally`, `catch` or `onError`.
 *
 * Read: files drawing a dialog and holding a controlled text field, plus, in any
 * file, every `onConfirm`/`onSubmit`/`onSave` of a dialog, with nested callbacks
 * and one hop into local functions.
 *
 * Modes:
 *   node check-dialog-close-on-refusal.mjs                    # report and exit 1
 *   node check-dialog-close-on-refusal.mjs --baseline         # only NEW findings fail
 *   node check-dialog-close-on-refusal.mjs --write-baseline   # snapshot current
 *   node check-dialog-close-on-refusal.mjs --quiet            # exit code only
 *
 * Baseline: frontend/scripts/dialog-close-baseline.json (one entry per file,
 * handler, close call and occurrence). Keep it empty.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const SRC = resolve(ROOT, "src");
const BASELINE_PATH = resolve(ROOT, "scripts/dialog-close-baseline.json");

/** A state setter that closes a surface. */
const CLOSING_SETTER =
  /^set[A-Za-z0-9_$]*?(?:Open|Dialog|Modal|Sheet|Confirm|Asking|Visible|Shown|Picker|Panel|Overlay|Renaming|Deleting|Merging|Editing)$/;

/** Calls that close a surface the reader was typing into. */
const CLOSING_CALL = new Set([
  "onClose",
  "close",
  "dismiss",
  "handleClose",
  "onDismiss",
  "hide",
]);

/**
 * A prop callback carrying the dialog's mutation. `onClose`, `onCancel` and
 * `onOpen` are the dialog's own controls.
 */
const WRITE_CALLBACK =
  /^on(?:Save|Confirm|Submit|Approve|Reject|Tag|Add|Create|Update|Delete|Remove|Finish|Start|Undo|Put|Rename|Upload|Send|Publish|Duplicate|Complete|Retry|Export|Import|Archive|Restore|Move|Reverse|Adjust|Receive|Pick|Execute|Apply|Link|Assign|Verify|Invite|Grant|Revoke)\w*$/;

/**
 * A file that draws a dialog or sheet: a surface covering the work. A popover
 * closing after a pick is not this class.
 */
const DIALOG = /<[A-Z]\w*(?:Dialog|Sheet|Modal)\b|role="dialog"/;

/** A controlled text field, the work a close takes with it. */
const TYPED_STATE = /useState(?:<[^>]*>)?\(\s*["'`]/;

/** The attributes that hand a dialog its answer. */
const CONFIRM_ATTRIBUTE = /^on(?:Confirm|Submit|Save)$/;

const MUTATION = new Set(["mutate", "mutateAsync"]);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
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

const calleeName = (call) => {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return "";
};

/** `.mutate(…)`, `.mutateAsync(…)` or a write-shaped `on…(…)` call. */
export function isMutationCall(node) {
  if (!ts.isCallExpression(node)) return false;
  const name = calleeName(node);
  if (MUTATION.has(name)) return true;
  return WRITE_CALLBACK.test(name);
}

/** The close this call performs, as short text, or null. */
export function closeName(node) {
  if (!ts.isCallExpression(node)) return null;
  const callee = node.expression;
  if (ts.isIdentifier(callee)) {
    if (CLOSING_CALL.has(callee.text)) return `${callee.text}()`;
    if (CLOSING_SETTER.test(callee.text)) {
      const value = node.arguments[0];
      if (!value) return null;
      if (
        value.kind === ts.SyntaxKind.FalseKeyword ||
        value.kind === ts.SyntaxKind.NullKeyword
      ) {
        return `${callee.text}(${value.getText()})`;
      }
      if (ts.isObjectLiteralExpression(value)) {
        const none = value.properties.some(
          (property) =>
            ts.isPropertyAssignment(property) &&
            ts.isStringLiteral(property.initializer) &&
            property.initializer.text === "none",
        );
        if (none) return `${callee.text}({ type: "none" })`;
      }
    }
  }
  return null;
}

/** Is `node` inside a callback property/argument the named call owns? */
function insideCallNamed(node, names, stopAt) {
  for (let cur = node.parent; cur && cur !== stopAt; cur = cur.parent) {
    if (ts.isCallExpression(cur) && names.includes(calleeName(cur))) {
      return true;
    }
    if (
      ts.isPropertyAssignment(cur) &&
      (ts.isIdentifier(cur.name) || ts.isStringLiteral(cur.name)) &&
      names.includes(cur.name.text)
    ) {
      return true;
    }
  }
  return false;
}

const inside = (node, names, stopAt) => insideCallNamed(node, names, stopAt);

/** The nearest enclosing function of `node`, not counting `node` itself. */
function enclosingFunction(node) {
  for (let cur = node.parent; cur; cur = cur.parent) {
    if (ts.isFunctionLike(cur)) return cur;
  }
  return null;
}

function functionName(fn, source) {
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  const parent = fn.parent;
  if (
    parent &&
    ts.isVariableDeclaration(parent) &&
    ts.isIdentifier(parent.name)
  )
    return parent.name.text;
  if (parent && ts.isPropertyAssignment(parent))
    return parent.name.getText(source);
  return "<arrow>";
}

/** Calls in `fn`'s own body, not in a nested function. */
function inBody(fn, visit) {
  const body = fn.body;
  if (!body) return;
  const walkNode = (node) => {
    if (node !== body && ts.isFunctionLike(node)) return;
    visit(node);
    ts.forEachChild(node, walkNode);
  };
  walkNode(body);
}

/**
 * Functions declared in this file by name, so a handler that delegates
 * (`{ setOpen(false); save(); }`) is read through them, one hop.
 */
function localFunctions(source) {
  const byName = new Map();
  const visit = (node) => {
    if (ts.isFunctionDeclaration(node) && node.name) {
      byName.set(node.name.text, node);
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) ||
        ts.isFunctionExpression(node.initializer))
    ) {
      byName.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return byName;
}

/** The mutation calls and close calls a handler makes, in source order. */
export function handlerEvents(fn, local = new Map(), seen = new Set()) {
  const mutations = [];
  const closes = [];
  inBody(fn, (node) => {
    if (isMutationCall(node)) {
      const awaited = ts.isAwaitExpression(node.parent);
      mutations.push({ node, awaited });
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      local.has(node.expression.text) &&
      !seen.has(node.expression.text)
    ) {
      seen.add(node.expression.text);
      const nested = handlerEvents(
        local.get(node.expression.text),
        local,
        seen,
      );
      mutations.push(...nested.mutations);
    }
    const closer = closeName(node);
    if (closer) closes.push({ node, name: closer });
  });
  return { mutations, closes };
}

/** The name `fn` is declared under, when it is a named function or a const. */
function declaredName(fn) {
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  const parent = fn.parent;
  if (
    parent &&
    ts.isVariableDeclaration(parent) &&
    ts.isIdentifier(parent.name)
  )
    return parent.name.text;
  return null;
}

/**
 * Whether `fn` is a request callback: "success" closes safely, "refusal" closes
 * when the dialog should stay, null is a handler of its own.
 */
function callbackKind(fn, refusalNames = new Set()) {
  let cur = fn;
  while (cur.parent && ts.isParenthesizedExpression(cur.parent))
    cur = cur.parent;
  const holder = cur.parent;
  if (holder) {
    if (ts.isPropertyAssignment(holder)) {
      const name =
        ts.isIdentifier(holder.name) || ts.isStringLiteral(holder.name)
          ? holder.name.text
          : "";
      if (name === "onSuccess") return "success";
      if (name === "onSettled" || name === "onError") return "refusal";
    }
    if (
      ts.isCallExpression(holder) &&
      ts.isPropertyAccessExpression(holder.expression) &&
      holder.arguments.includes(cur)
    ) {
      const method = holder.expression.name.text;
      if (method === "then") return "success";
      if (method === "catch" || method === "finally") return "refusal";
    }
  }
  return refusalNames.has(declaredName(fn) ?? "") ? "refusal" : null;
}

/** Why the close at `node` is not a refusal-safe one, or null. */
export function closeIsRefusalSafe(
  node,
  fn,
  local = new Map(),
  refusalNames = new Set(),
) {
  // Closing from a success callback is the right shape.
  const own = callbackKind(fn, refusalNames);
  if (own === "success") return null;
  if (own === "refusal") return "closes in a refusal path";
  if (inside(node, ["onSuccess", "then"], fn)) return null;

  // Closing from any of these runs on the refusal too.
  if (inside(node, ["onSettled", "onError"], fn)) {
    return "closes in a refusal path";
  }
  for (let cur = node.parent; cur && cur !== fn; cur = cur.parent) {
    if (ts.isCatchClause(cur)) return "closes in catch";
    if (ts.isTryStatement(cur.parent) && cur.parent.finallyBlock === cur) {
      return "closes in finally";
    }
  }

  const { mutations } = handlerEvents(fn, local);
  if (mutations.length === 0) return null;

  const start = node.getStart();
  const before = mutations.filter((m) => m.node.getStart() < start);
  const afterAwaited = mutations.some(
    (m) => m.awaited && m.node.getStart() < start,
  );

  if (before.length === 0) return "closes before the request";
  if (afterAwaited) return null;
  return "closes right after an un-awaited request";
}

/**
 * Findings for one file's text: `{ line, handler, close, reason }`.
 */
export function closeOnRefusalIn(rel, text) {
  const kind = /\.tsx$/.test(rel) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(
    rel,
    text,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
    kind,
  );
  const out = [];
  if (!DIALOG.test(text)) return out;

  // A dialog's confirm handlers, inline or named: they keep it open only by
  // returning the request's promise.
  const typed = TYPED_STATE.test(text);
  const confirmNames = new Set();
  const confirmNodes = new Set();
  const collect = (node) => {
    if (
      ts.isJsxAttribute(node) &&
      CONFIRM_ATTRIBUTE.test(node.name.getText())
    ) {
      const value = node.initializer;
      if (value && ts.isJsxExpression(value) && value.expression) {
        const expression = value.expression;
        if (ts.isIdentifier(expression)) confirmNames.add(expression.text);
        else confirmNodes.add(expression);
      }
    }
    ts.forEachChild(node, collect);
  };
  collect(source);

  const local = localFunctions(source);
  // Functions handed to a request's refusal path by name (`onSettled: close`,
  // `.catch(close)`) are refusal callbacks wherever their declaration sits.
  const refusalNames = new Set();
  const refusalPass = (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      (node.name.getText() === "onSettled" ||
        node.name.getText() === "onError") &&
      ts.isIdentifier(node.initializer)
    ) {
      refusalNames.add(node.initializer.text);
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      (node.expression.name.text === "catch" ||
        node.expression.name.text === "finally") &&
      node.arguments[0] &&
      ts.isIdentifier(node.arguments[0])
    ) {
      refusalNames.add(node.arguments[0].text);
    }
    ts.forEachChild(node, refusalPass);
  };
  refusalPass(source);

  // The confirm handlers and the local functions they call, nested callbacks
  // included: closes in `onSettled`, `onError` or `.catch` run on refusal too.
  const roots = new Set();
  const addRoot = (fn) => {
    if (!fn || roots.has(fn)) return;
    roots.add(fn);
    inBody(fn, (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        local.has(node.expression.text)
      ) {
        addRoot(local.get(node.expression.text));
      }
    });
  };
  for (const node of confirmNodes) addRoot(node);
  for (const name of confirmNames) {
    const fn = local.get(name);
    if (fn) addRoot(fn);
  }
  for (const name of refusalNames) {
    const fn = local.get(name);
    if (fn) addRoot(fn);
  }

  const visit = (node, nested = false) => {
    if (ts.isFunctionLike(node) && node.body) {
      const name = functionName(node, source);
      const root = roots.has(node) || confirmNames.has(name);
      if (typed || nested || root) {
        const { closes } = handlerEvents(node, local);
        for (const close of closes) {
          const reason = closeIsRefusalSafe(
            close.node,
            node,
            local,
            refusalNames,
          );
          if (reason) {
            out.push({
              file: rel,
              line:
                source.getLineAndCharacterOfPosition(close.node.getStart())
                  .line + 1,
              handler: functionName(node, source),
              close: close.name,
              reason,
            });
          }
        }
      }
      ts.forEachChild(node, (child) => visit(child, nested || root));
      return;
    }
    ts.forEachChild(node, (child) => visit(child, nested));
  };
  visit(source);
  return out;
}

const keyOf = (finding) => finding.key;

/**
 * Baseline keys. Inline handlers all read `<arrow>`, so the close call and its
 * occurrence are part of the identity.
 */
export function withKeys(findings) {
  const counts = new Map();
  return findings.map((finding) => {
    const base = `${finding.file} :: ${finding.handler} :: ${finding.close}`;
    const occurrence = (counts.get(base) ?? 0) + 1;
    counts.set(base, occurrence);
    return { ...finding, key: `${base} :: #${occurrence}` };
  });
}

function readBaseline() {
  return existsSync(BASELINE_PATH)
    ? JSON.parse(readFileSync(BASELINE_PATH, "utf8")).sites
    : {};
}

function runCli() {
  const quiet = process.argv.includes("--quiet");
  const baselineMode = process.argv.includes("--baseline");
  const writeBaseline = process.argv.includes("--write-baseline");

  const files = walk(SRC)
    .map((file) => relative(SRC, file).split("\\").join("/"))
    .filter(isScanned);
  const findings = withKeys(
    files.flatMap((rel) =>
      closeOnRefusalIn(rel, readFileSync(resolve(SRC, rel), "utf8")),
    ),
  );

  if (writeBaseline) {
    const sites = {};
    for (const finding of findings) sites[keyOf(finding)] = 1;
    const body = {
      generatedBy:
        "node scripts/check-dialog-close-on-refusal.mjs --write-baseline",
      note:
        "Dialogs that close before the server accepted the change. One entry " +
        "per file, handler, close call and occurrence; a plain run fails on " +
        "any entry the tree no longer holds as well as on a new one, and " +
        "--write-baseline is the only writer.",
      sites,
    };
    writeFileSync(BASELINE_PATH, `${JSON.stringify(body, null, 2)}\n`);
    console.log(
      `dialog-close-baseline.json written: ${Object.keys(sites).length} ` +
        `dialog handler(s).`,
    );
    process.exit(0);
  }

  const frozen = readBaseline();
  const fresh = findings.filter((finding) => !frozen[keyOf(finding)]);
  const held = new Set(findings.map(keyOf));
  const paid = Object.keys(frozen).filter((key) => !held.has(key));

  const visible = baselineMode ? fresh : findings;
  if (visible.length > 0) {
    if (!quiet) {
      console.error(
        `\ndialog-close-refusal: ${visible.length} handler(s) close before ` +
          `the server accepted:\n`,
      );
      for (const finding of visible) {
        console.error(
          `  ${finding.file}:${finding.line} :: ${finding.handler} :: ` +
            `${finding.close} — ${finding.reason}`,
        );
      }
      console.error(
        "\nClose the dialog in onSuccess (or after `await mutateAsync(…)`), " +
          "and leave it open on the refusal so the typed answer and the " +
          "server's sentence stay where the reader is.",
      );
    }
    process.exit(1);
  }

  if (baselineMode && paid.length > 0) {
    if (!quiet) {
      console.error(
        `\ndialog-close-refusal: ${paid.length} baselined site(s) are fixed ` +
          "— drop them with --write-baseline so the ratchet only turns down:\n",
      );
      for (const key of paid) console.error(`  ${key}`);
    }
    process.exit(1);
  }

  if (!quiet) {
    const scope = baselineMode ? "held by the baseline" : "in the tree";
    console.log(
      `dialog-close-refusal: ${findings.length} finding(s) ${scope} ` +
        `(${files.length} file(s) scanned).`,
    );
  }
  process.exit(0);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  runCli();
}
