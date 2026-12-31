#!/usr/bin/env node
/**
 * check-quantity-render.mjs
 *
 * A unit of measure reaches the screen through a resolver, never as it came off
 * the wire: the stored symbol ("pcs") is canonical, not localized
 * (`formatQuantityLocalized` also fixes the `numeric(10,3)` decimals). Only the
 * symbol is read: quantities also appear in comparisons and payloads.
 *
 * A read passes when a shared resolver, a unit-catalogue lookup or a same-file
 * wrapper reaching one encloses it. A symbol bound to a name is followed to
 * where the name goes, unless a resolver or computation produced the name.
 *
 * Not read:
 *   - a string literal `"uom_symbol"` (e.g. an import column name);
 *   - `uom_symbol:` as an object key;
 *   - a statement body (anything holding a `;`);
 *   - a component prop (`uomSymbol={unitSymbol}`): the consumer's render is
 *     read where written.
 * An i18n interpolation value (`t("...", { unit })`) IS read.
 *
 * Modes:
 *   node check-quantity-render.mjs                    # report and exit 1
 *   node check-quantity-render.mjs --baseline         # only NEW findings fail
 *   node check-quantity-render.mjs --write-baseline   # snapshot current
 *   node check-quantity-render.mjs --quiet            # exit code only
 *
 * Baseline: frontend/scripts/quantity-render-baseline.json. Keep it empty.
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { blankComments } from "./source-text.mjs";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const SRC = resolve(ROOT, "src");
const BASELINE_PATH = resolve(ROOT, "scripts/quantity-render-baseline.json");

/**
 * The shared resolvers. `lib/i18nHelpers.ts` alone may read a symbol without
 * one; `wmsUnitLabel` wraps `unitLabel`, `quantityText` and `readableAmount`
 * wrap `formatQuantityLocalized`.
 */
export const RESOLVERS = [
  "formatQuantityLocalized",
  "getDocumentUnitLabel",
  "quantityText",
  "readableAmount",
  "unitLabel",
  "wmsUnitLabel",
];

/**
 * A unit-catalogue lookup counts as resolving: `common:units.<symbol>` or
 * `items:uomSymbols.<name>`. That there are two is a separate matter.
 */
const UNITS_KEY =
  /common:units\.|items:uomSymbols\.|items:uomNames\.|`units\.\$\{|["']units\.["']/;

/** A property read of the symbol. The Sales API names the field `unit`. */
const SYMBOL_READ =
  /(?:\.\s*(?:uom_symbol|unit_symbol|unit)|\buom\.symbol)\b(?!\s*:)/g;

/** A template's `${...}` is code; its static text is not. */
const LITERAL_HOLE = /\$\{(?:[^{}]|\{[^{}]*\})*\}/g;

/**
 * The source with comments and literal text blanked, offsets and `${…}` holes
 * kept: `"standing.unit"` in a key is not a read.
 */
function blankLiterals(source) {
  const spans = [];
  const text = blankComments(source, (start, end) => spans.push([start, end]));
  const chars = text.split("");
  const blank = (from, to) => {
    for (let i = from; i < to; i++) {
      if (chars[i] !== "\n") chars[i] = " ";
    }
  };
  for (const [start, end] of spans) {
    if (source[start] !== "`") {
      blank(start, end);
      continue;
    }
    const innerStart = start + 1;
    const innerEnd = end - 1;
    const inner = source.slice(innerStart, innerEnd);
    let cursor = innerStart;
    for (const hole of inner.matchAll(LITERAL_HOLE)) {
      const holeStart = innerStart + hole.index;
      const holeEnd = holeStart + hole[0].length;
      blank(cursor, holeStart);
      cursor = holeEnd;
    }
    blank(cursor, innerEnd);
  }
  return { text, masked: chars.join("") };
}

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
  // The resolver's own home: it reads the symbol to translate it.
  if (rel === "lib/i18nHelpers.ts") return false;
  if (rel === "utils/formatters.ts") return false;
  if (rel === "modules/warehouse/unitLabels.ts") return false;
  return true;
}

/** Comments blanked, not removed, so the line number stays true. */
/** Names defined in this file whose body reaches a resolver. */
export function localResolvers(text) {
  const names = new Set();
  const decl = /(?:const|let|var|function)\s+([A-Za-z0-9_$]+)\s*(?:=|\()/g;
  let match;
  while ((match = decl.exec(text)) !== null) {
    const body = text.slice(match.index, match.index + 1500);
    if (RESOLVERS.some((r) => body.includes(r)) || UNITS_KEY.test(body)) {
      names.add(match[1]);
    }
  }
  return names;
}

/** The innermost braces a position sits in, as offsets into `text`. */
export function braceBounds(text, index) {
  let start = index;
  let depth = 0;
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
  let end = index;
  depth = 0;
  for (let i = index; i < text.length; i++) {
    const char = text[i];
    if (char === "{") depth++;
    else if (char === "}") {
      if (depth === 0) {
        end = i;
        break;
      }
      depth--;
    }
  }
  return { start, end: end + 1 };
}

/** The braced expression a position sits in. */
export function bracedAround(text, index) {
  const { start, end } = braceBounds(text, index);
  return text.slice(start, end);
}

/**
 * The callees whose parentheses are still open at a position. A resolved call on
 * the line above is not evidence: it must enclose the read.
 */
export function enclosingCalls(text, index) {
  const calls = [];
  let depth = 0;
  for (let i = index; i >= 0; i--) {
    const char = text[i];
    if (char === ")") depth++;
    else if (char === "(") {
      if (depth > 0) {
        depth--;
        continue;
      }
      const callee = text
        .slice(Math.max(0, i - 80), i)
        .match(/([A-Za-z0-9_$]+)\s*$/);
      // The arguments written before the read: this is where a
      // `common:units.` lookup sits when the symbol is only its fallback.
      calls.push({
        name: callee?.[1] ?? "",
        args: text.slice(i + 1, index),
        at: i,
      });
      if (calls.length >= 4) break;
    }
  }
  return calls;
}

/** A statement is a decision, not a sentence anyone reads. */
export function isStatement(expr) {
  if (expr.includes(";")) return true;
  return /^\{\s*(?:const|let|var|if|return|for|while|function)\b/.test(expr);
}

/** Translators — the calls whose object argument becomes a sentence. */
const TRANSLATORS = new Set(["t", "tDyn", "tDynamic", "translate", "tFor"]);

/**
 * An object being built is a payload, read where it is rendered. Except a
 * translator's interpolation argument, which is a render.
 */
export function isPayloadObject(expr, enclosing = []) {
  if (
    !/^\{\s*(?:(?:[A-Za-z_$][\w$]*|"[^"]+"|'[^']+')\s*(?::|,)|\.\.\.)/.test(
      expr,
    )
  )
    return false;
  return !enclosing.some((call) => TRANSLATORS.has(call.name));
}

/** The line a position is on. */
function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

/**
 * The end of a binding's statement: the `;` at depth zero, skipping strings and
 * templates.
 */
function statementEnd(text, from) {
  let depth = 0;
  let quote = "";
  const limit = Math.min(text.length, from + 2000);
  for (let i = from; i < limit; i++) {
    const char = text[i];
    if (quote) {
      if (char === "\\") i++;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === "(" || char === "[" || char === "{") depth++;
    else if (char === ")" || char === "]" || char === "}") {
      if (depth === 0) return i + 1;
      depth--;
    } else if (char === ";" && depth === 0) return i + 1;
  }
  return limit;
}

/**
 * Names a raw symbol read was bound to, with the binding's offset. Not those
 * resolved in the right-hand side, nor derived from the read (a predicate, a
 * `useCallback` handler): the result is not the unit.
 */
export function rawAliases(text, inScope, masked = text) {
  const names = new Map();
  const decl = /(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*/g;
  let match;
  while ((match = decl.exec(text)) !== null) {
    const name = match[1];
    const at = match.index;
    const from = at + match[0].length;
    const to = statementEnd(text, from);
    const rhs = text.slice(from, to);
    if (inScope.some((n) => rhs.includes(`${n}(`)) || UNITS_KEY.test(rhs))
      continue;
    let carries = false;
    let read;
    SYMBOL_READ.lastIndex = from;
    while ((read = SYMBOL_READ.exec(text)) !== null && read.index < to) {
      if (masked[read.index] !== text[read.index]) continue;
      // Only a call inside the right-hand side derives the value; one opened
      // before it (`memo(function C() { … })`) wraps the whole binding.
      const enclosing = enclosingCalls(text, read.index).filter(
        (call) => call.at >= from,
      );
      if (!enclosing.some((c) => c.name && !inScope.includes(c.name))) {
        carries = true;
        break;
      }
    }
    SYMBOL_READ.lastIndex = 0;
    if (!carries) continue;
    names.set(name, at);
  }
  return names;
}

/**
 * Whether the braces at `start` hold a JSX attribute value. An assigned object
 * matches too and is a payload by the same rule.
 */
function isJsxAttributeValue(text, start) {
  let i = start - 1;
  while (i >= 0 && /\s/.test(text[i])) i--;
  if (text[i] !== "=") return false;
  i--;
  while (i >= 0 && /\s/.test(text[i])) i--;
  return /[A-Za-z0-9_$:-]/.test(text[i] ?? "");
}

/** The raw symbol renders a bound name reaches. */
export function aliasFindings(text, name, from, inScope) {
  const findings = [];
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const read = new RegExp(`\\b${escaped}\\b`, "g");
  let match;
  while ((match = read.exec(text)) !== null) {
    const index = match.index;
    // Only what comes after the binding is carried by it.
    if (index < from) continue;
    // The binding itself, a member of something else, a key written beside it.
    if (
      /(?:const|let|var)\s+$/.test(text.slice(Math.max(0, index - 12), index))
    )
      continue;
    if (text[index - 1] === ".") continue;
    if (/^\s*:/.test(text.slice(index + name.length, index + name.length + 4)))
      continue;
    const expr = bracedAround(text, index);
    if (isStatement(expr)) continue;
    const enclosing = enclosingCalls(text, index);
    if (enclosing.some((call) => inScope.includes(call.name))) continue;
    if (inScope.some((n) => expr.includes(`${n}(`))) continue;
    if (isPayloadObject(expr, enclosing)) continue;
    if (UNITS_KEY.test(expr)) continue;
    if (enclosing.some((call) => UNITS_KEY.test(call.args))) continue;
    if (enclosing.some((call) => TRANSLATORS.has(call.name))) {
      findings.push({ line: lineOf(text, index) });
      continue;
    }
    const { start } = braceBounds(text, index);
    if (isJsxAttributeValue(text, start)) continue;
    // A render shows the value itself: the braced expression opens with the
    // name, not with a call that merely receives it.
    const afterOpen = text.slice(start + 1).trimStart();
    if (!afterOpen.startsWith(name)) continue;
    if (/[A-Za-z0-9_$]/.test(afterOpen[name.length] ?? "")) continue;
    findings.push({ line: lineOf(text, index) });
  }
  return findings;
}

/**
 * Lines where `formatQuantityLocalized` gets a literal `null` / `undefined`
 * unit: with no symbol read, nothing else catches it. A unitless count uses
 * `formatQuantityValue`.
 */
export function nullUnitCalls(text) {
  const lines = [];
  const call =
    /formatQuantityLocalized\(\s*[^,()]+,\s*(?:[^,()]|\([^()]*\))+,\s*(?:null|undefined)\s*[,)]/g;
  let match;
  while ((match = call.exec(text)) !== null) {
    lines.push(lineOf(text, match.index));
  }
  return lines;
}

/** The raw symbol renders of one file. */
export function rawUnitsIn(rel, source) {
  const { text, masked } = blankLiterals(source);
  const inScope = [...RESOLVERS, ...localResolvers(text)];
  const findings = [];
  SYMBOL_READ.lastIndex = 0;
  let match;
  while ((match = SYMBOL_READ.exec(text)) !== null) {
    if (masked[match.index] !== text[match.index]) continue;
    const expr = bracedAround(text, match.index);
    if (isStatement(expr)) continue;
    // A resolver counts when it ENCLOSES the read, in the braces or as a call
    // still open here (a `defaultValue` inside `tDyn("common:units…")`).
    const enclosing = enclosingCalls(text, match.index);
    if (isPayloadObject(expr, enclosing)) continue;
    if (
      inScope.some(
        (n) => expr.includes(`${n}(`) || enclosing.some((c) => c.name === n),
      )
    )
      continue;
    if (UNITS_KEY.test(expr)) continue;
    if (enclosing.some((c) => UNITS_KEY.test(c.args))) continue;
    // A component prop is the consumer's to print; a translator's argument
    // stays a finding.
    if (
      !enclosing.some((c) => TRANSLATORS.has(c.name)) &&
      isJsxAttributeValue(text, braceBounds(text, match.index).start)
    )
      continue;
    findings.push({ file: rel, line: lineOf(text, match.index) });
  }
  for (const [name, from] of rawAliases(text, inScope, masked)) {
    for (const { line } of aliasFindings(text, name, from, inScope)) {
      findings.push({ file: rel, line });
    }
  }
  for (const line of nullUnitCalls(text)) findings.push({ file: rel, line });
  return findings;
}

export function findingKey(f) {
  return f.file;
}

export function tally(findings) {
  const counts = new Map();
  for (const f of findings) {
    const key = findingKey(f);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function diffBaseline(findings, baselineCounts) {
  const current = tally(findings);
  const base = new Map(Object.entries(baselineCounts ?? {}));
  const added = [];
  const fixed = [];
  for (const [key, count] of current) {
    const was = base.get(key) ?? 0;
    if (count > was) added.push({ key, was, now: count });
  }
  for (const [key, was] of base) {
    const now = current.get(key) ?? 0;
    if (now < was) fixed.push({ key, was, now });
  }
  return { added, fixed, current };
}

function main() {
  const args = process.argv.slice(2);
  const useBaseline = args.includes("--baseline");
  const writeBaseline = args.includes("--write-baseline");
  const quiet = args.includes("--quiet");

  const files = walk(SRC)
    .map((f) => relative(SRC, f).split("\\").join("/"))
    .filter(isScanned);

  const findings = files.flatMap((rel) =>
    rawUnitsIn(rel, readFileSync(resolve(SRC, rel), "utf8")),
  );

  if (writeBaseline) {
    writeFileSync(
      BASELINE_PATH,
      JSON.stringify(
        {
          raw: Object.fromEntries([...tally(findings)].sort()),
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      `quantity-render baseline written: ${findings.length} raw read(s) → scripts/quantity-render-baseline.json`,
    );
    process.exit(0);
  }

  const baseline =
    useBaseline && existsSync(BASELINE_PATH)
      ? JSON.parse(readFileSync(BASELINE_PATH, "utf8")).raw
      : {};
  const { added, fixed } = diffBaseline(findings, baseline);

  if (added.length > 0) {
    console.error(
      `\nquantity-render: ${added.length} NEW raw unit symbol render(s)\n`,
    );
    for (const { key, was, now } of added) {
      console.error(was === 0 ? `  ${key}` : `  ${key}  (${was} → ${now})`);
    }
    console.error(
      "\nPut the quantity and its unit through `formatQuantityLocalized(t, " +
        "quantity, symbol, rounding)` — it reads `common:units.<symbol>` for " +
        "the word and `uom.rounding` for the decimals, so the number stops " +
        "carrying the database's scale at the same time.",
    );
    process.exit(1);
  }

  if (!quiet) {
    const total = [...tally(findings).values()].reduce((a, b) => a + b, 0);
    console.log(
      `quantity-render: ${files.length} file(s) scanned, ${total} raw read(s) (all in the baseline).`,
    );
    if (fixed.length > 0) {
      console.log(
        `✓ ${fixed.length} baseline entr(y/ies) improved — run --write-baseline to refresh.`,
      );
    }
  }
  process.exit(0);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
