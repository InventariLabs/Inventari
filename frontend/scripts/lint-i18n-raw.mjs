#!/usr/bin/env node
/**
 * lint-i18n-raw.mjs
 *
 * Fails on hardcoded user-facing English that bypasses i18n.
 *
 * Scope, over every source directory under src/:
 *   - toast.success|error|info|warning|loading|message|dismiss(...) with a bare
 *     string, template, or raw branch of `?:`, `??`, `||`
 *   - window.alert / window.confirm
 *   - `errorFallback` and the fallback passed to extractApiError(), shown when
 *     the API sends no message
 *   - aria-label, aria-description, aria-placeholder, alt, errorFallback,
 *     placeholder and title written out rather than translated
 *   - JSX text nodes holding a word of three or more letters that is not a name
 *     or symbol (FIXED_TEXT, UNIT_SYMBOLS)
 *   - name/label/title literals in module-scope option arrays; objects
 *     describing a service (`logo`, `docsUrl`, `defaultBaseUrl`) are exempt, as
 *     a provider keeps its name
 *   - fixed prose beside a t() call in a template (`${t("…")} (${qty} left)`)
 *
 * Attribute values without prose are allowed: codes and symbols without
 * lowercase letters, e-mail examples, URLs, hostnames, paths / model ids,
 * <tag> placeholders. The address and path exemptions hold only for one
 * unbroken token.
 *
 * Out of scope:
 *   - {{ placeholders }} in t() defaultValue strings
 *   - tests, __tests__/, __mocks__/
 *   - a string literal in a JSX expression outside a text attribute
 *     (`{cond ? "create" : "edit"}`): mostly keys and compared values, which a
 *     syntax tree cannot tell from prose
 *
 * Usage:
 *   node frontend/scripts/lint-i18n-raw.mjs          # exit 1 on violations
 *   node frontend/scripts/lint-i18n-raw.mjs --quiet  # only summary
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, relative, join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, "..");
const SEARCH_DIRS = ["src"];
const SKIP_PATH_PARTS = ["__tests__", "__mocks__", "/test/", "/tests/"];
const SKIP_FILES = new Set(["setup.ts"]);
// Colocated specs sit next to the component, not in __tests__ — skip them too,
// otherwise the attribute check fires on assertions, not on shipped UI.
const SKIP_FILE_RE = /\.(test|spec)\.[tj]sx?$/;

const TOAST_METHODS = new Set([
  "success",
  "error",
  "info",
  "warning",
  "loading",
  "message",
  "dismiss",
  "promise",
]);

/** A JSX attribute whose value a person reads, as text or as a tooltip. */
const TEXT_ATTRIBUTES = new Set([
  "alt",
  "aria-description",
  "aria-label",
  "aria-placeholder",
  "errorFallback",
  "placeholder",
  "title",
]);

// Language-neutral attribute literal: no lowercase letters, e-mail, URL,
// hostname, path or model id, or <tag> placeholder. The `@`, `/` and dot
// exemptions hold only for one token: "file and/or folder" is prose.
const looksLanguageNeutral = (s) => {
  const text = s.trim();
  return (
    !/\p{Ll}/u.test(text) ||
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ||
    /^https?:\/\/\S+$/.test(text) ||
    /^\S*\/\S*$/.test(text) ||
    /^[\w.-]+\.[\w.-]+$/.test(text) ||
    /^<[a-z]+>(\.\.\.)?$/i.test(text)
  );
};

// `{t(` in a template literal without `$` renders the key verbatim.
const T17_TEMPLATE_KEY = /`[^`]*[^$]\{t\(/g;

const allowIfLooksLikeI18nKey = (s) =>
  /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i.test(s);

// ---------------------------------------------------------------------------
// What a text is allowed to be in a translated interface
// ---------------------------------------------------------------------------

/**
 * Text nodes that stay as written in every language: names of products and
 * standards, which are cited, not translated.
 */
const FIXED_TEXT = new Set([
  "Inventari",
  "Inventari Ecosystem",
  "Nutri",
  "Fluent",
  "Open Food Facts",
  "ODbL",
]);

/** Units and symbols: the short lowercase words a text node may hold. */
const UNIT_SYMBOLS = new Set([
  "g",
  "kg",
  "mg",
  "ml",
  "l",
  "mm",
  "cm",
  "m",
  "kcal",
  "kj",
  "pcs",
  "szt",
  "h",
  "min",
  "s",
  "c",
  "f",
]);

/** Entities are markup: `&middot;` must not read as the word "middot". */
const HTML_ENTITY_RE = /&[a-zA-Z]+;/g;

/** A lowercase identifier — `announcements`, `storage_location` — is a name
 *  the code gives a thing, not a sentence a reader reads. */
const TECHNICAL_ID_RE = /^[a-z][a-z0-9_]*$/;

/** Letters only: `Fluent ·` normalises to `Fluent`. */
const normaliseForLookup = (s) =>
  s
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const isFixedText = (text) => {
  const key = normaliseForLookup(text);
  return FIXED_TEXT.has(key) || UNIT_SYMBOLS.has(key);
};

/** At least one run of letters long enough to be a word rather than a tick. */
const carriesWord = (s) =>
  s.split(/[^\p{L}]+/u).some((w) => w.length >= 3 && /\p{Ll}/u.test(w));

// ---------------------------------------------------------------------------
// Regex rule — a missing `$` is a property of one line, not a node
// ---------------------------------------------------------------------------

function checkLines(rel, text, report) {
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    T17_TEMPLATE_KEY.lastIndex = 0;
    let m17;
    while ((m17 = T17_TEMPLATE_KEY.exec(lines[i])) !== null) {
      report(
        `${rel}:${i + 1}: template literal contains \`{t(\` without \`$\` — missing interpolation?`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// AST rules — a line cannot see a node, and these are nodes
// ---------------------------------------------------------------------------

const isServiceDescriptor = (objectLiteral) =>
  objectLiteral.properties.some(
    (p) =>
      ts.isPropertyAssignment(p) &&
      ts.isIdentifier(p.name) &&
      ["logo", "docsUrl", "defaultBaseUrl"].includes(p.name.text),
  );

const stringOf = (node) =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
    ? node.text
    : null;

const isTCall = (node) =>
  ts.isCallExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === "t";

/** The fixed text of a template literal, or null when t() fills part of it —
 *  the glued-English rule reports that shape on its own. */
const templateText = (node) =>
  ts.isTemplateExpression(node)
    ? node.templateSpans.some((span) => isTCall(span.expression))
      ? null
      : [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(
          "",
        )
    : null;

/** Every literal a display slot can show, including `?:`, `??`, `||` branches;
 *  t() calls contribute none. */
function displayTexts(node) {
  if (!node) return [];
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node)
  ) {
    return displayTexts(node.expression);
  }
  const literal = stringOf(node);
  if (literal !== null) return [literal];
  const template = templateText(node);
  if (template !== null) return [template];
  if (ts.isConditionalExpression(node)) {
    return [...displayTexts(node.whenTrue), ...displayTexts(node.whenFalse)];
  }
  if (ts.isBinaryExpression(node)) {
    const operator = node.operatorToken.kind;
    if (
      operator === ts.SyntaxKind.QuestionQuestionToken ||
      operator === ts.SyntaxKind.BarBarToken
    ) {
      return [...displayTexts(node.left), ...displayTexts(node.right)];
    }
  }
  return [];
}

/** The strings a JSX attribute writes out, across the literal shapes JSX
 *  allows and the branches of a conditional value. */
function attributeTexts(initializer) {
  if (!initializer) return [];
  if (ts.isStringLiteral(initializer)) return [initializer.text];
  if (ts.isJsxExpression(initializer) && initializer.expression) {
    return displayTexts(initializer.expression);
  }
  return [];
}

/** A display string that bypasses t() and carries lowercase text to read. */
const isRawDisplayText = (raw) => {
  const text = raw.trim();
  return (
    text.length > 0 &&
    !isFixedText(text) &&
    !allowIfLooksLikeI18nKey(text) &&
    !/^[\d.]+$/.test(text) &&
    !looksLanguageNeutral(text)
  );
};

function checkAst(rel, text, kind, report) {
  const source = ts.createSourceFile(
    rel,
    text,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
    kind,
  );
  const lineOf = (node) =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  const visit = (node) => {
    // 1. A bare text node between two tags.
    if (ts.isJsxText(node)) {
      const shown = node.text
        .replace(HTML_ENTITY_RE, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (shown && !isFixedText(shown) && carriesWord(shown)) {
        report(
          `${rel}:${lineOf(node)}: raw JSX text node "${shown.slice(0, 60)}" — move it through t()`,
        );
      }
    }

    // 2. A text attribute written out instead of translated.
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(source);
      if (TEXT_ATTRIBUTES.has(name)) {
        for (const value of attributeTexts(node.initializer)) {
          if (isRawDisplayText(value)) {
            report(
              `${rel}:${lineOf(node)}: raw string "${value.trim().slice(0, 60)}" in ${name}= — move it through t()`,
            );
          }
        }
      }
    }

    // 3. A toast or a browser dialog given its sentence directly.
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const toastCall =
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "toast" &&
        TOAST_METHODS.has(callee.name.text);
      const dialogCall =
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "window" &&
        (callee.name.text === "alert" || callee.name.text === "confirm");
      if (toastCall || dialogCall) {
        for (const value of displayTexts(node.arguments[0])) {
          if (isRawDisplayText(value)) {
            report(
              `${rel}:${lineOf(node)}: raw string "${value.trim().slice(0, 60)}" passed directly to ${callee.getText(source)}()`,
            );
          }
        }
      }
    }

    // The sentence extractApiError() falls back on, wherever it is shown.
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "extractApiError"
    ) {
      for (const value of displayTexts(node.arguments[1])) {
        if (isRawDisplayText(value)) {
          report(
            `${rel}:${lineOf(node)}: raw string "${value.trim().slice(0, 60)}" as the extractApiError() fallback — move it through t()`,
          );
        }
      }
    }

    // 4. An error fallback: useAppMutation shows it as a toast whenever the
    //    API sends no message of its own.
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "errorFallback"
    ) {
      for (const value of displayTexts(node.initializer)) {
        if (isRawDisplayText(value)) {
          report(
            `${rel}:${lineOf(node)}: raw string "${value.trim().slice(0, 60)}" in errorFallback — move it through t()`,
          );
        }
      }
    }

    // 5. A label literal inside a table of options.
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const isModuleScope = ts.isSourceFile(node.parent?.parent?.parent);
      const initializer =
        node.initializer && ts.isAsExpression(node.initializer)
          ? node.initializer.expression
          : node.initializer;
      if (
        isModuleScope &&
        initializer &&
        ts.isArrayLiteralExpression(initializer)
      ) {
        for (const element of initializer.elements) {
          if (!ts.isObjectLiteralExpression(element)) continue;
          if (isServiceDescriptor(element)) continue;
          for (const prop of element.properties) {
            if (!ts.isPropertyAssignment(prop)) continue;
            if (!ts.isIdentifier(prop.name)) continue;
            if (!["name", "label", "title"].includes(prop.name.text)) continue;
            for (const value of displayTexts(prop.initializer)) {
              if (!value) continue;
              if (TECHNICAL_ID_RE.test(value)) continue;
              if (!isRawDisplayText(value) || !carriesWord(value)) continue;
              report(
                `${rel}:${lineOf(prop)}: raw string "${value.slice(0, 60)}" in a rendered ${prop.name.text} — move it through t()`,
              );
            }
          }
        }
      }
    }

    // 6. English glued onto a t() interpolation inside one template literal.
    if (ts.isTemplateExpression(node)) {
      const interpolatesT = node.templateSpans.some((span) =>
        isTCall(span.expression),
      );
      if (interpolatesT) {
        const chunks = [
          node.head.text,
          ...node.templateSpans.map((span) => span.literal.text),
        ];
        const prose = chunks.find((chunk) => {
          const raw = chunk.trim();
          if (!raw || looksLanguageNeutral(raw)) return false;
          const stripped = raw
            .replace(/[a-z]+:\/\/\S*/gi, "")
            .replace(/[^\p{L}\s]+/gu, " ");
          return carriesWord(stripped);
        });
        if (prose !== undefined) {
          report(
            `${rel}:${lineOf(node)}: raw string "${prose.trim().slice(0, 60)}" beside a t() interpolation — one key, not a sentence built from parts`,
          );
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  ts.forEachChild(source, visit);
}

// ---------------------------------------------------------------------------
// Walking and reporting
// ---------------------------------------------------------------------------

/** Every violation in the files, as text lines; exported for the test. */
export function findViolations(files) {
  const found = [];
  const report = (line) => found.push(line);
  for (const file of files) {
    if (SKIP_FILE_RE.test(file.path) || SKIP_FILES.has(file.path)) continue;
    checkLines(file.path, file.text, report);
    const kind = /\.tsx$/.test(file.path)
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS;
    checkAst(file.path, file.text, kind, report);
  }
  return found;
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_PATH_PARTS.some((p) => full.includes(p))) continue;
      walk(full, out);
    } else if (/\.(tsx?|jsx?)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** Every source file the gate reads; exported so a test catches the scan scope
 *  narrowing. */
export function collectFiles(root = ROOT) {
  const files = [];
  for (const d of SEARCH_DIRS) {
    try {
      const abs = resolve(root, d);
      if (statSync(abs).isDirectory()) walk(abs, files);
    } catch {
      /* missing dir is OK */
    }
  }
  return files.map((full) => ({
    path: relative(root, full),
    text: readFileSync(full, "utf8"),
  }));
}

// Only run the CLI when executed, not when imported by the test.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const quiet = process.argv.includes("--quiet");
  const violations = findViolations(collectFiles());

  for (const line of violations) console.error(line);

  if (quiet && violations.length > 0) {
    console.error(`\nlint-i18n-raw: ${violations.length} violation(s)`);
  } else if (violations.length === 0) {
    console.log("lint-i18n-raw: 0 violations");
  }

  if (violations.length > 0) process.exit(1);
}
