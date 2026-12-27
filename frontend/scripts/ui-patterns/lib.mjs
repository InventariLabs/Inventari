/**
 * Shared corpus walk and parsing (`<Button>` tags, className literals), so
 * detectors cannot drift apart.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

export const SRC = new URL("../../src/", import.meta.url).pathname;

/** The heights `tailwind.config.js` names, as they stand after `h-`. */
export const NAMED_SIZE = "(?:control(?:-sm|-lg)?|record-row|touch)";

let cached = null;
let cachedScripts = null;

/**
 * Every non-test file under `src/` whose name passes `keep`. Walked in Node: the
 * frontend container's BusyBox grep has no `--include`.
 */
function read(keep) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && entry.name !== "node_modules")
          walk(full);
        continue;
      }
      if (!keep(entry.name)) continue;
      out.push({ path: relative(SRC, full), text: readFileSync(full, "utf8") });
    }
  };
  walk(SRC);

  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** Every non-test `.tsx` under `src/` — the corpus of rendered markup. */
export function sourceFiles() {
  cached ??= read(
    (name) => name.endsWith(".tsx") && !name.endsWith(".test.tsx"),
  );
  return cached;
}

/**
 * The same corpus plus non-test `.ts`: hooks can hand a component a finished
 * sentence. Markup detectors stay on `sourceFiles`, so their counts keep their
 * meaning.
 */
export function scriptFiles() {
  cachedScripts ??= read(
    (name) =>
      (name.endsWith(".ts") || name.endsWith(".tsx")) &&
      !name.endsWith(".test.ts") &&
      !name.endsWith(".test.tsx") &&
      !name.endsWith(".d.ts"),
  );
  return cachedScripts;
}

/** 1-indexed line number of an offset, for a `file:line` a terminal can open. */
export function lineAt(text, index) {
  return text.slice(0, index).split("\n").length;
}

/**
 * The text with block comments blanked, newlines and offsets kept, so examples
 * in doc comments are not findings. Block only: `//` also lives in every URL.
 */
export function withoutBlockComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (match) =>
    match.replace(/[^\n]/g, " "),
  );
}

/**
 * The offset of a tag's closing `>`, or -1. Not `[^>]*>`: `onClick={() => …}`
 * holds a `>` that would cut off the className.
 */
export function tagEnd(text, start) {
  let depth = 0;
  let quote = null;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];

    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (ch === ">" && depth === 0) return i;
  }
  return -1;
}

/** Opening tags of one component, with the offset each starts at. */
export function openingTags(text, component) {
  const out = [];

  for (const m of text.matchAll(new RegExp(`<${component}\\b`, "g"))) {
    const end = tagEnd(text, m.index);
    if (end === -1) continue;
    out.push({ tag: text.slice(m.index, end + 1), index: m.index });
  }
  return out;
}

/**
 * Opening tags of a component, each with the className of the element directly
 * enclosing it (a layout rule needs the real parent, not the preceding tag).
 *
 * A heuristic stack walk that stays total: an unclosed tag or a fragment holds
 * nothing, and an unmatched closing tag is ignored. The parent also reports
 * whether its className is a literal; an expression is only a maybe.
 */
export function openingTagsWithParent(text, component) {
  const stack = [];
  const out = [];

  const tokens = [];
  for (const m of text.matchAll(/<[A-Za-z][A-Za-z0-9.]*/g))
    tokens.push({ at: m.index, closing: false, name: m[0].slice(1) });
  for (const m of text.matchAll(/<\/([A-Za-z][A-Za-z0-9.]*)/g))
    tokens.push({ at: m.index, closing: true, name: m[1] });
  tokens.sort((a, b) => a.at - b.at);

  const parentOf = () =>
    stack.length
      ? stack[stack.length - 1]
      : { className: null, literal: false };

  for (const { at, closing, name } of tokens) {
    if (closing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const end = tagEnd(text, at);
    if (end === -1) continue;
    const tag = text.slice(at, end + 1);
    const selfClosing = tag.endsWith("/>");
    const className = classNameOf(tag);

    if (name === component) {
      const parent = parentOf();
      out.push({
        tag,
        index: at,
        parentClassName: parent.className,
        parentClassNameIsLiteral: parent.literal,
      });
    }
    if (!selfClosing)
      stack.push({
        name,
        className,
        literal: className !== null && classNameIsLiteral(tag),
      });
  }

  return out;
}

/**
 * The offset of the tag's own `className=`, or -1. Not `indexOf`: JSX in a prop
 * (`rightIcon={<button className=…>}`) has its own.
 */
function ownClassNameAt(tag) {
  let depth = 0;
  let quote = null;

  for (let i = 0; i < tag.length; i++) {
    const ch = tag[i];

    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (depth === 0 && tag.startsWith("className=", i)) return i;
  }
  return -1;
}

/**
 * The inside of `className=` (string, template or `cn(...)` call), or null.
 */
export function classNameOf(tag) {
  const at = ownClassNameAt(tag);
  if (at === -1) return null;

  const rest = tag.slice(at + "className=".length);

  if (rest.startsWith('"')) {
    const end = rest.indexOf('"', 1);
    return end === -1 ? null : rest.slice(1, end);
  }
  if (!rest.startsWith("{")) return null;

  let depth = 0;
  let quote = null;

  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];

    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return rest.slice(1, i);
  }
  return null;
}

/**
 * Whether the className is a plain string. An expression's classes may render
 * only on some branches; a rule that must be sure asks this.
 */
export function classNameIsLiteral(tag) {
  const at = ownClassNameAt(tag);
  return at !== -1 && tag[at + "className=".length] === '"';
}

/**
 * The text with block and line comments blanked, offsets kept: needed by rules
 * reading tag names, which `//` lines often mention. `//` after `:` is a URL.
 */
export function withoutComments(text) {
  return withoutBlockComments(text).replace(
    /(^|[^:])\/\/[^\n]*/g,
    (match, lead) => lead + " ".repeat(match.length - lead.length),
  );
}

/**
 * The `?` of the first ternary and its `:`, quote- and bracket-aware; `?.` and
 * `??` are skipped.
 */
function firstTernary(expr) {
  let quote = null;
  let depth = 0;
  let start = -1;
  let pending = 0;

  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];

    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if ("({[".includes(ch)) depth++;
    else if (")}]".includes(ch)) depth--;
    else if (ch === "?") {
      if (expr[i + 1] === "." || expr[i + 1] === "?") i++;
      else if (start === -1) {
        start = i;
        depth = 0;
      } else pending++;
    } else if (ch === ":" && start !== -1 && depth === 0) {
      if (pending > 0) pending--;
      else return { question: start, colon: i };
    }
  }
  return null;
}

/** Hard stop: a className with several ternaries is not worth exploding. */
const MAX_ALTERNATIVES = 8;

/**
 * Every class list a className expression can produce. Ask each branch: joined,
 * one padded branch hides a bare one.
 */
export function classNameAlternatives(className) {
  if (!className) return [""];

  const expand = (expr, out) => {
    if (out.length >= MAX_ALTERNATIVES) return;

    const found = firstTernary(expr);
    if (!found) {
      out.push(expr);
      return;
    }
    const head = expr.slice(0, findConditionStart(expr, found.question));
    const tail = expr.slice(found.colon + 1);
    // The condition itself holds no classes, so each alternative is the text
    // around the ternary plus one of its branches.
    expand(head + expr.slice(found.question + 1, found.colon) + tail, out);
    expand(head + tail, out);
  };

  const out = [];
  expand(className, out);
  return out;
}

/**
 * Where a ternary's condition begins; up to the `?` is a test, never classes.
 */
function findConditionStart(expr, question) {
  for (let i = question - 1; i >= 0; i--) {
    if (",({[".includes(expr[i])) return i + 1;
  }
  return 0;
}

/**
 * The className without responsive modifiers. `cn()` is twMerge, which resolves
 * per variant group: a plain `h-8` leaves `md:h-10` standing.
 */
export function withoutResponsive(className) {
  return className.replace(/\b[a-z]+:[^\s"'`]+/g, "");
}

/** The `size="…"` a tag asks for, or `"default"` when it asks for none. */
export function sizeOf(tag) {
  return tag.match(/size="([a-zA-Z]+)"/)?.[1] ?? "default";
}
