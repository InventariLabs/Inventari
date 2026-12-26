#!/usr/bin/env node
/**
 * check-module-boundaries.mjs
 *
 * Records which modules reach into which others, and fails on new edges. Two
 * boundaries: module to module (only its public API, AGENTS.md), and module to
 * Core only through `@/module-sdk`, or `@/module-public-sdk` for a page without
 * an account. Older modules' direct core paths are recorded per module and
 * specifier; a new one for that module is a finding.
 *
 * Not counted: `shared` and `settings` (shared by design, AGENTS.md
 * "Module-First File Placement"), and specs.
 *
 * Out of scope:
 *   - `require("…")`: a build error in this ESM tree;
 *   - a specifier with `${…}`: its target is only known at runtime. A plain
 *     backtick specifier is counted.
 * A relative specifier that leaves its module is resolved and counted.
 *
 * The baseline is deliberately not registered in check-suppressions.mjs: it maps
 * today's wiring, mostly legitimate, rather than listing debt.
 *
 * Modes:
 *   node check-module-boundaries.mjs                  # full report, exit 1
 *   node check-module-boundaries.mjs --baseline       # fail only on NEW edges
 *   node check-module-boundaries.mjs --write-baseline # refresh the record
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

// `import.meta.dirname` is the real directory under node and under vitest
// alike; the `import.meta.url` pathname is not (a URL on vitest's jsdom).
const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const MODULES = resolve(ROOT, "src/modules");
const BASELINE_PATH = resolve(ROOT, "scripts/module-boundaries-baseline.json");

/** Layers every module may lean on — see the header. */
export const SHARED_LAYERS = new Set(["shared", "settings"]);

/**
 * A specifier pointing into a module by any route: `from`, `import()`,
 * `export * from`, in any quote. The lookahead skips `${…}`.
 */
const ALIAS_SPECIFIER_RE =
  /["'`](?![^"'`\n]*\$\{)@\/modules\/([a-z_]+)((?:\/[^"'`\n]*)?)["'`]/g;

/**
 * The one file a module publishes for its dependents (`moduleApi.ts`, see
 * FRONTEND_MODULE_GUIDE). Reaching it is not an edge.
 */
export const MODULE_API_FILE = "moduleApi";

/**
 * A relative specifier, static or dynamic; resolved against the importing file,
 * as whether `../../x` leaves the module depends on its depth.
 */
const RELATIVE_SPECIFIER_RE =
  /(?:from\s+|import\(\s*)["'`](?![^"'`\n]*\$\{)(\.[^"'`]+)["'`]/g;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

export function isCountedFile(rel) {
  if (!/\.(ts|tsx)$/.test(rel)) return false;
  if (/\.test\.tsx?$/.test(rel)) return false;
  if (rel.includes("__tests__/")) return false;
  return true;
}

/** Modules a file reaches into, minus its own and the shared layers. */
export function crossings(rel, text, modules = new Set()) {
  const owner = rel.split("/")[0];
  const dir = rel.split("/").slice(0, -1);
  const found = new Set();

  const add = (target) => {
    if (!target || target === owner) return;
    if (SHARED_LAYERS.has(target)) return;
    found.add(target);
  };

  for (const match of text.matchAll(ALIAS_SPECIFIER_RE)) {
    if (match[2] === `/${MODULE_API_FILE}`) continue;
    add(match[1]);
  }

  for (const match of text.matchAll(RELATIVE_SPECIFIER_RE)) {
    const parts = [...dir];
    for (const segment of match[1].split("/")) {
      if (segment === "." || segment === "") continue;
      if (segment === "..") parts.pop();
      else parts.push(segment);
    }
    const target = parts[0];
    if (parts.length === 2 && parts[1] === MODULE_API_FILE) continue;
    // Count a relative hop only into a known module. With no module list the
    // landing cannot be verified, so count it rather than drop an edge.
    if (modules.size > 0 && !modules.has(target)) continue;
    add(target);
  }

  return [...found].sort().map((target) => `${rel} → ${target}`);
}

export function edgesIn(files, readFile) {
  const modules = new Set(files.map((rel) => rel.split("/")[0]));
  const edges = [];
  for (const rel of files) {
    if (!isCountedFile(rel)) continue;
    edges.push(...crossings(rel, readFile(rel), modules));
  }
  return edges.sort();
}

/**
 * The specifiers a module may use to reach Core; the public one is narrower, so
 * a page without an account does not pull in the application.
 */
export const MODULE_SDKS = new Set(["@/module-sdk", "@/module-public-sdk"]);

/**
 * Also allowed: `declare module "@/lib/moduleRegistry/slotProps"`, which adds a
 * module's own slot to `SlotDataMap`. Interface merging only works through the
 * declaring module, so the SDK cannot re-export it.
 */
const SLOT_AUGMENTATION_RE =
  /declare\s+module\s+["']@\/lib\/moduleRegistry\/slotProps["']/g;

const CORE_ALIAS_RE = /["'`](?![^"'`\n]*\$\{)@\/([A-Za-z0-9_./-]+)["'`]/g;

/**
 * A relative import as written, side-effect imports included; `${…}` skipped.
 */
const RELATIVE_IMPORT_RE =
  /(?:from\s+|import\s*\(\s*|import\s+)["'`](?![^"'`\n]*\$\{)(\.[^"'`]*)["'`]/g;

/**
 * The `@/…` entry a relative specifier resolves to, or `undefined` when it stays
 * inside the module or lands in another one.
 */
function canonicalCoreSpecifier(rel, specifier) {
  const parts = ["src", "modules", ...rel.split("/").slice(0, -1)];
  for (const segment of specifier.split("/")) {
    if (segment === "." || segment === "") continue;
    if (segment === "..") {
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  if (parts[0] !== "src" || parts.length < 2) return undefined;
  if (parts[1] === "modules") return undefined;
  const path = parts
    .slice(1)
    .join("/")
    .replace(/\.(tsx?|jsx?|mjs)$/, "")
    .replace(/\/index$/, "");
  return path ? `@/${path}` : undefined;
}

/**
 * Core paths a module file imports outside the SDK, as `module → @/path`,
 * relative spellings resolved to the same entry. `@/modules/…` belongs to the
 * first rule.
 */
export function coreImports(rel, text) {
  const owner = rel.split("/")[0];
  const found = new Set();
  text = text.replace(SLOT_AUGMENTATION_RE, "");
  for (const match of text.matchAll(CORE_ALIAS_RE)) {
    const path = match[1];
    if (MODULE_SDKS.has(`@/${path}`) || path.startsWith("modules/")) continue;
    found.add(`@/${path}`);
  }
  for (const match of text.matchAll(RELATIVE_IMPORT_RE)) {
    const canonical = canonicalCoreSpecifier(rel, match[1]);
    if (canonical) found.add(canonical);
  }
  return [...found].sort().map((specifier) => `${owner} → ${specifier}`);
}

export function coreImportsIn(files, readFile) {
  const imports = [];
  for (const rel of files) {
    if (!isCountedFile(rel)) continue;
    imports.push(...coreImports(rel, readFile(rel)));
  }
  return [...new Set(imports)].sort();
}

function readBaseline() {
  const baseline = existsSync(BASELINE_PATH)
    ? JSON.parse(readFileSync(BASELINE_PATH, "utf8"))
    : {};
  return {
    edges: new Set(baseline.edges ?? []),
    coreImports: new Set(baseline.coreImports ?? []),
  };
}

function reportFresh(label, fresh, nextStep) {
  console.error(`${label}: ${fresh.length} NEW import(s) across a boundary\n`);
  for (const entry of fresh) console.error(`  ${entry}`);
  console.error(`\n${nextStep}`);
}

function main() {
  const files = walk(MODULES).map((f) =>
    relative(MODULES, f).split("\\").join("/"),
  );
  const read = (rel) => readFileSync(resolve(MODULES, rel), "utf8");
  const edges = edgesIn(files, read);
  const core = coreImportsIn(files, read);
  const args = process.argv.slice(2);

  if (args.includes("--write-baseline")) {
    writeFileSync(
      BASELINE_PATH,
      JSON.stringify({ edges, coreImports: core }, null, 2) + "\n",
    );
    console.log(
      `module-boundaries baseline written: ${edges.length} edge(s), ` +
        `${core.length} core import(s) → scripts/module-boundaries-baseline.json`,
    );
    process.exit(0);
  }

  if (args.includes("--baseline")) {
    const baseline = readBaseline();
    const freshEdges = edges.filter((e) => !baseline.edges.has(e));
    const freshCore = core.filter((e) => !baseline.coreImports.has(e));

    if (freshEdges.length > 0 || freshCore.length > 0) {
      if (freshEdges.length > 0)
        reportFresh(
          "module-boundaries",
          freshEdges,
          "Go through the module's public API, move the shared piece into " +
            "src/modules/shared, or lift it to Core. Do NOT grandfather it.",
        );
      if (freshCore.length > 0)
        reportFresh(
          "module-boundaries (core)",
          freshCore,
          "Import the name from @/module-sdk. If the SDK does not export it " +
            "yet, add it there — that is a supported, additive change — and " +
            "import it from the module. Do NOT grandfather the path.",
        );
      process.exit(1);
    }

    const healed = [...baseline.edges].filter((b) => !edges.includes(b));
    const healedCore = [...baseline.coreImports].filter(
      (b) => !core.includes(b),
    );
    const healedNote =
      healed.length + healedCore.length > 0
        ? `, ${healed.length + healedCore.length} removed since baseline. ` +
          "Run --write-baseline to refresh."
        : ".";
    console.log(
      `module-boundaries passed baseline: ${edges.length} known edge(s), ` +
        `${core.length} known core import(s)${healedNote}`,
    );
    process.exit(0);
  }

  console.log(
    `module-boundaries: ${edges.length} edge(s), ${core.length} core import(s)`,
  );
  for (const edge of edges) console.log(`  ${edge}`);
  for (const entry of core) console.log(`  ${entry}`);
  process.exit(edges.length > 0 || core.length > 0 ? 1 : 0);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
