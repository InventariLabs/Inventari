#!/usr/bin/env node
/**
 * The App Store has to show every module `GET /modules/available` returns under
 * its default filter: a module nobody can see cannot be switched on.
 *
 * That list is backend truth (module directories with a manifest, without
 * `is_reference` ones, plus the virtual entries of app/api/modules.py). The
 * frontend container cannot see the backend tree, so a snapshot crosses; where
 * both trees are visible (host, pre-commit, CI) it is verified against the
 * backend.
 *
 * There a frontend module is also held to its backend manifest's name: the
 * registry shows its routes only when that name is enabled, so
 * `warrantyTracker` beside `warranty_tracker` would silently have no screens.
 *
 *   node check-module-catalog.mjs                 verify (or read-only)
 *   node check-module-catalog.mjs --sync-backend  refresh the snapshot
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const SNAPSHOT_PATH = resolve(ROOT, "scripts/module-catalog.json");
const BACKEND_MODULES = resolve(ROOT, "../backend/app/modules");
const MODULES_API = resolve(ROOT, "../backend/app/api/modules.py");
const FRONTEND_MODULES = resolve(ROOT, "src/modules");

/**
 * Modules with no directory, assembled in the endpoint and parsed from it. An
 * unreadable block is an error: a silently shorter catalog would check less.
 */
function readVirtualModules() {
  const source = readFileSync(MODULES_API, "utf8");
  const start = source.indexOf("virtual_modules = [");
  if (start === -1)
    throw new Error(
      `no 'virtual_modules = [' in ${relative(ROOT, MODULES_API)} — the ` +
        "endpoint changed shape and this gate can no longer read it",
    );

  const end = source.indexOf("\n    ]", start);
  if (end === -1)
    throw new Error(
      `'virtual_modules' in ${relative(ROOT, MODULES_API)} does not close ` +
        "where this gate expects it to",
    );

  return [...source.slice(start, end).matchAll(/name='([a-z_]+)'/g)].map(
    (m) => m[1],
  );
}

/** Every module the store must show, or null when the backend is not mounted. */
function readCatalog() {
  if (!existsSync(BACKEND_MODULES) || !existsSync(MODULES_API)) return null;

  const names = readVirtualModules();
  for (const entry of readdirSync(BACKEND_MODULES, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;

    const manifest = join(BACKEND_MODULES, entry.name, "manifest.json");
    if (!existsSync(manifest)) continue;

    if (JSON.parse(readFileSync(manifest, "utf8")).is_reference !== true)
      names.push(entry.name);
  }
  return names.sort();
}

/**
 * Frontend modules registering under another name than the backend module of
 * the same directory. A packaged module has one directory name in both trees,
 * which the backend holds equal to its manifest's `name`.
 */
function nameMismatches() {
  if (!existsSync(FRONTEND_MODULES)) return [];
  const problems = [];
  for (const entry of readdirSync(FRONTEND_MODULES, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = join(BACKEND_MODULES, entry.name, "manifest.json");
    if (!existsSync(manifestPath)) continue;
    const source = ["module.ts", "module.tsx"]
      .map((file) => join(FRONTEND_MODULES, entry.name, file))
      .find((path) => existsSync(path));
    if (!source) continue;
    const registered = readFileSync(source, "utf8").match(
      /moduleRegistry\.register\(\s*\{[\s\S]*?\bname:\s*["'`]([^"'`]+)["'`]/,
    )?.[1];
    const expected = JSON.parse(readFileSync(manifestPath, "utf8")).name;
    if (registered !== expected) {
      problems.push(
        `${entry.name}: the frontend module registers as ` +
          `${JSON.stringify(registered ?? null)}, the backend manifest is ` +
          `${JSON.stringify(expected)}`,
      );
    }
  }
  return problems;
}

const snapshot = existsSync(SNAPSHOT_PATH)
  ? JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8"))
  : [];
const actual = readCatalog();

if (process.argv.includes("--sync-backend")) {
  if (actual === null) {
    console.error(
      `✗ --sync-backend needs the backend tree at ${relative(ROOT, BACKEND_MODULES)}`,
    );
    process.exit(1);
  }
  writeFileSync(SNAPSHOT_PATH, `${JSON.stringify(actual, null, 2)}\n`);
  console.log(`✓ module catalog snapshot refreshed (${actual.length} modules)`);
  process.exit(0);
}

if (actual === null) {
  console.log(
    `module-catalog: ${snapshot.length} module(s), snapshot only ` +
      "(backend tree not mounted here)",
  );
  process.exit(0);
}

const mismatched = nameMismatches();
if (mismatched.length > 0) {
  for (const line of mismatched) console.error(`MODULE-NAME MISMATCH  ${line}`);
  console.error(
    "✗ a frontend module must register under its backend manifest's name: " +
      "the registry shows its routes only when that name is enabled",
  );
  process.exit(1);
}

const added = actual.filter((name) => !snapshot.includes(name));
const removed = snapshot.filter((name) => !actual.includes(name));

if (added.length > 0 || removed.length > 0) {
  for (const name of added) console.error(`MODULE-CATALOG ADDED   ${name}`);
  for (const name of removed) console.error(`MODULE-CATALOG REMOVED ${name}`);
  console.error(
    "✗ module catalog snapshot is stale — run: npm run check:modules:catalog:sync-backend",
  );
  process.exit(1);
}

console.log(
  `module-catalog: ${actual.length} module(s) the store must show, snapshot matches`,
);
