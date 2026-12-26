#!/usr/bin/env node
/**
 * select-e2e-specs.mjs
 *
 * The browser suite is too slow for every merge, so this picks from a diff the
 * specs it can break:
 *
 *  - a changed spec,
 *  - a spec importing (directly or via a helper) a changed file, or reading a
 *    changed E2E data file,
 *  - a spec spelling a removed catalog text (`check-e2e-catalog-text.mjs`),
 *  - for a changed `frontend/src/modules/<m>/` or `backend/app/modules/<m>/`
 *    (tests, docs and translations excluded): specs named after the module or
 *    opening a route of its `module.ts`,
 *  - for a changed component drawing a form field, or the stylesheet: the
 *    field-row alignment scan.
 *
 * A change to the Playwright config, shared fixture, global setup, router or app
 * shell selects the full suite.
 *
 *   node frontend/scripts/select-e2e-specs.mjs [--base <ref>] [--run]
 *
 * Spec paths (relative to `frontend/`) go to stdout, reasons to stderr. Range:
 * merge base of `--base` (default `origin/dev`) and HEAD to the working tree.
 * Runs on the host (needs git).
 *
 * `--run` runs them against the stack `VITE_API_URL` names, project by project
 * in dependency order with `--no-deps` (else each dependency runs in full).
 * Every phase runs even after a red one.
 *
 * Exit 1 when a run is red, 2 when the base cannot be read.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, posix, resolve } from "node:path";

import {
  literals,
  staleTextSince,
  unescaped,
} from "./check-e2e-catalog-text.mjs";
import { blankComments } from "./source-text.mjs";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/

/** What every screen or every spec stands on: a change selects the suite. */
const SHARED_SHELL = [
  /^frontend\/playwright\.config\.ts$/,
  /^frontend\/tests\/e2e\/(?:fixtures\/base|globalSetup|globalTeardown)\.ts$/,
  /^frontend\/src\/(?:(?:App|Root|PublicApp|main)\.tsx|publicRoutes\.ts)$/,
  /^frontend\/src\/lib\/moduleRegistry(?:\.ts|\/[^./]+\.tsx?)$/,
  /^frontend\/src\/components\/(?:(?:AppShell|ModuleShell)|shell\/[^./]+)\.tsx?$/,
];

const MODULE_FILE =
  /^(?:frontend\/src|backend\/app)\/modules\/([^/]+)\/(?!(?:.*\/)?(?:__tests__|tests|i18n)\/)(?!.*(?:\.test\.|\.md$))/;

/** The spec that measures the form rows of its screens. */
const FORM_ROWS_SPEC = "tests/e2e/a11y-axe.spec.ts";
/** A field in markup: a native control, or a component named as one. */
const FORM_FIELD =
  /<(?:input|select|textarea|\w*(?:Input|Select|Textarea|Combobox|Picker|Field))\b/;

/** Whether a change to this file can move the fields of a form row. */
function movesFields(path, read) {
  if (path === "frontend/src/index.css") return true;
  if (!/^frontend\/src\/.*(?<!\.test)\.tsx$/.test(path)) return false;
  return FORM_FIELD.test(read(path.slice("frontend/".length)) ?? "");
}

/**
 * Playwright's projects in dependency order, one entry per invocation; a test
 * checks it against `playwright.config.ts`.
 */
export const PHASES = [
  ["chromium", "mobile", "pl-PL"],
  ["module-gate"],
  ["approvals"],
  ["approvals-mobile"],
  ["value-tracking"],
  ["announcements"],
  ["org-profile"],
];

/** The route paths a `module.ts` declares, as expressions matching one whole. */
function routePatterns(source) {
  return [...blankComments(source).matchAll(/\bpath:\s*["'](\/[^"']+)["']/g)]
    .map(([, path]) =>
      path
        .split("/")
        .map((part) =>
          part.startsWith(":")
            ? "[^/?#]+"
            : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        )
        .join("/"),
    )
    .map((path) => new RegExp(`^${path}/?(?=$|[?#$)])`));
}

const IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*["'](\.[^"']*)["']/g;

/**
 * The specs a diff can break, `{ full, specs: Map<spec, reasons[]> }`; `full`
 * names the files that selected the whole suite.
 *
 * @param changed  touched paths, relative to the repository
 * @param specs    every spec, relative to `frontend/`
 * @param read     source of a `frontend/`-relative path, or null
 * @param stale    catalog matcher findings, `[{ spec, old }]`
 */
export function selectSpecs({ changed, specs, read, stale = [] }) {
  const full = changed.filter((path) =>
    SHARED_SHELL.some((pattern) => pattern.test(path)),
  );
  const selected = new Map();
  const select = (spec, reason) => {
    const reasons = selected.get(spec) ?? [];
    if (!reasons.includes(reason)) selected.set(spec, [...reasons, reason]);
  };

  const diff = new Set(
    changed
      .filter((path) => path.startsWith("frontend/"))
      .map((path) => path.slice("frontend/".length)),
  );
  const data = [...diff].filter(
    (path) => path.startsWith("tests/e2e/") && !/\.(?:tsx?|md)$/.test(path),
  );
  const modules = new Set(
    changed.map((path) => path.match(MODULE_FILE)?.[1]).filter(Boolean),
  );
  const routes = [...modules].map((module) => ({
    module,
    name: new RegExp(
      `/${module.replaceAll("_", "-")}(?:-[^/]*)?\\.spec\\.ts$`,
    ),
    patterns: routePatterns(read(`src/modules/${module}/module.ts`) ?? ""),
  }));

  const form = changed.find((path) => movesFields(path, read));
  if (form && specs.includes(FORM_ROWS_SPEC))
    select(FORM_ROWS_SPEC, `form rows: ${form}`);

  for (const spec of specs) {
    if (diff.has(spec)) select(spec, "changed");
    // The spec and everything it imports, transitively.
    const closure = new Set([spec]);
    for (const file of closure) {
      const source = read(file);
      if (source === null) continue;
      for (const [, target] of blankComments(source).matchAll(IMPORT)) {
        const path = posix.join(posix.dirname(file), target);
        const found = ["", ".ts", ".tsx", "/index.ts"]
          .map((end) => path + end)
          .find((candidate) => diff.has(candidate) || read(candidate) !== null);
        if (found) closure.add(found);
      }
      for (const path of data)
        if (source.includes(basename(path))) select(spec, `reads ${path}`);
    }
    for (const file of closure)
      if (file !== spec && diff.has(file)) select(spec, `imports ${file}`);
    for (const finding of stale)
      if (closure.has(finding.spec))
        select(spec, `spells removed text ${JSON.stringify(finding.old)}`);

    if (routes.length === 0) continue;
    const opened = literals(read(spec) ?? "").map((literal) =>
      unescaped(literal.text).replace(/^\^/, "").trim(),
    );
    for (const { module, name, patterns } of routes) {
      if (name.test(spec)) select(spec, `module ${module}: named after it`);
      else if (
        opened.some((text) => patterns.some((pattern) => pattern.test(text)))
      )
        select(spec, `module ${module}: opens its route`);
    }
  }

  if (full.length > 0)
    for (const spec of specs) select(spec, "full suite");
  return { full, specs: selected };
}

function git(...args) {
  return execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function read(path) {
  const file = join(ROOT, path);
  return existsSync(file) && statSync(file).isFile()
    ? readFileSync(file, "utf8")
    : null;
}

function playwright(args, options) {
  return spawnSync("npx", ["playwright", "test", ...args], {
    cwd: ROOT,
    ...options,
  });
}

/** The exit code of the selected specs' run. */
function run(files, full) {
  // The suite whole is the config's own business: its order and its projects.
  // A run a signal ended has no status, and is not a green one.
  if (full) return playwright([], { stdio: "inherit" }).status ?? 1;
  const listing = playwright(
    ["--list", "--no-deps", "--pass-with-no-tests", ...files],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (listing.status !== 0) {
    console.error(`${listing.stdout}${listing.stderr}`);
    return 1;
  }
  const listed = new Set(
    [...listing.stdout.matchAll(/^\s*\[([^\]]+)\] ›/gm)].map(([, name]) => name),
  );
  const red = [];
  for (const phase of PHASES) {
    const projects = phase.filter((project) => listed.has(project));
    if (projects.length === 0) continue;
    const { status } = playwright(
      [
        ...projects.map((project) => `--project=${project}`),
        "--no-deps",
        "--pass-with-no-tests",
        // One directory per phase: a run empties its own before it starts.
        `--output=test-results/${projects[0]}`,
        ...files,
      ],
      { stdio: "inherit" },
    );
    if (status !== 0) red.push(...projects);
  }
  if (red.length === 0) return 0;
  console.error(`e2e selection: red in ${red.join(", ")}.`);
  return 1;
}

/** The exit code of one run. */
function main(argv) {
  const flag = argv.indexOf("--base");
  const base = flag === -1 ? "origin/dev" : argv[flag + 1];
  let changed;
  let stale;
  try {
    const from = git("merge-base", base, "HEAD").trim();
    changed = git("diff", "--name-only", "--no-renames", from)
      .split("\n")
      .filter(Boolean);
    stale = staleTextSince(base);
  } catch (error) {
    console.error(
      `e2e selection: cannot read the changes since ${base}: ${error.stderr?.trim() || error.message}\nFetch it, or name another base with --base <ref>.`,
    );
    return 2;
  }

  const specs = readdirSync(join(ROOT, "tests/e2e"), { recursive: true })
    .filter((path) => path.endsWith(".spec.ts"))
    .map((path) => `tests/e2e/${path}`)
    .sort();
  const selection = selectSpecs({ changed, specs, read, stale });
  const files = [...selection.specs.keys()];
  const full = selection.full.length > 0;

  console.error(
    `e2e selection since ${base}: ${files.length} of ${specs.length} specs${full ? `, the full suite (${selection.full.join(", ")})` : ""}.`,
  );
  if (!full)
    for (const [spec, reasons] of selection.specs)
      console.error(`  ${spec}: ${reasons.join("; ")}`);
  for (const file of files) console.log(file);

  if (!argv.includes("--run") || files.length === 0) return 0;
  return run(files, full);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = main(process.argv.slice(2));
}
