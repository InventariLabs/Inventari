#!/usr/bin/env node
/**
 * check-route-reachability.mjs
 *
 * Finds routes, static (src/App.tsx) or from a module.ts `routes` array, that
 * nothing in the UI leads to: mounted is not reachable. A parameterized route
 * counts one reference to any instance, except `/settings/modules/:name`: each
 * backend module with a settings schema needs a reference to its own instance,
 * or a settings screen inside the module.
 *
 *   1. App.tsx `<Route path>` values, nesting resolved by a line-based context
 *      stack.
 *   2. Module `routes`; index routes and `settingsSections` are skipped.
 *   3. References in src/** (tests excluded): `to`, `href`, `navigate()`,
 *      `linkTo`, template literals included, plus moduleNav item paths (must be
 *      absolute) and each launcher tile target (`launcher.linkTo ??
 *      moduleNav.basePath ?? routes[0].path`, as in `resolveModuleTarget`).
 *   4. A route passes on a matching reference or a DEEPLINK_ALLOWLIST entry
 *      (email links, redirect aliases).
 *
 * Modes:
 *   node check-route-reachability.mjs                # full report, exit 1
 *   node check-route-reachability.mjs --baseline     # only NEW unreachable fail
 *   node check-route-reachability.mjs --write-baseline  # snapshot current
 *
 * Baseline: frontend/scripts/route-reachability-baseline.json. Keep it empty:
 * add a nav entry or remove the dead route.
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

import { blankComments } from "./source-text.mjs";

// fileURLToPath, not `new URL(…).pathname`: vitest's jsdom URL polyfill chokes
// on import.meta.url and the script's test would resolve ROOT to nowhere.
const ROOT = resolve(fileURLToPath(import.meta.url), "..", ".."); // frontend/
const SRC = resolve(ROOT, "src");
const APP_TSX = resolve(SRC, "App.tsx");
const BASELINE_PATH = resolve(ROOT, "scripts/route-reachability-baseline.json");

// ---------------------------------------------------------------------------
// Routes reachable from outside the UI (external links, bookmarks, redirect
// aliases). Each entry says why it needs no in-app reference.
// ---------------------------------------------------------------------------
const DEEPLINK_ALLOWLIST = [
  // Auth pages — reached via redirects, email links and external bookmarks.
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password/:token", // password-reset email link (backend sends it)
  "/join", // organization invite email link
  "/join/:token", // same invite link, older links carry the code in the path
  "/onboarding", // post-registration flow (redirected to, never linked)
  // The address a printed QR opens (backend scan_links.scan_url): reached
  // from a phone camera reading a label, never from a link in the app.
  "/s/*",
  // Stable launcher URL — no in-app link by design.
  "/launcher",
  // Backward-compatibility redirect aliases (old paths → new module homes).
  // Referenced by old bookmarks/external links; intentionally kept.
  "/warehouse",
  "/items",
  "/items/add",
  "/items/:id",
  "/categories",
  "/scan",
  "/storages",
  "/storages/:id",
  "/labels",
  "/stats",
  "/stats/inventory",
  "/stats/analytics",
  "/stock-takes",
  "/stock-takes/:id/counting",
  // The webhooks screen lives at /settings/webhooks; this flat path was a
  // second, header-less copy of it and now only redirects.
  "/webhooks",
  // The old address of the mail server and AI connections screens.
  "/settings/developer",
  // The whole content of this page was a sentence and a button pointing at
  // apps, which is also where the sidebar links. Now a redirect.
  "/settings/modules",
  // Both redirect to the "Workspace mode" screen.
  "/settings/workspace",
  "/settings/focus",
  // Module redirect aliases: `/warehouse` (now History) and
  // `/warehouse/profile` (now `/warehouse/settings`, query and hash kept).
  "/warehouse",
  "/warehouse/profile",
  // `/maker/bom` was the second formula editor, removed when composing a
  // formula moved onto the recipe screen; redirects to the catalog.
  "/maker/bom",
  // The parent of every recipe's address, typed or cut short by hand; the
  // list of recipes is the catalog, so it redirects there.
  "/maker/recipes",
  // The old zone drill-down address; it opens the storages screen with that
  // node selected.
  "/inventory/locations/zone/:zoneId",
];

// ---------------------------------------------------------------------------
// 1. App.tsx route extraction
// ---------------------------------------------------------------------------

/**
 * `<Route path>` values as absolute patterns. Assumes App.tsx's layout: relative
 * paths hang off the `/` shell or nested `settings`; `index`, `*` and the
 * `.map()` blocks hold no static paths.
 */
function extractRoutes() {
  const lines = readFileSync(APP_TSX, "utf8").split(/\r?\n/);
  const routes = new Set();
  const stack = []; // absolute path contexts
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes("</Route>")) {
      stack.pop();
      continue;
    }
    // Only the tag: `<Routes>` in a docstring would push a phantom context. A
    // lookahead, because prettier may end the line right after `<Route`.
    if (!/<Route(?![A-Za-z0-9_])/.test(lines[i])) continue;

    // The path may sit lines below. The Route's own `>`/`/>` is at the same
    // indentation as `<Route`; JSX inside `element={…}` is deeper.
    let path = null;
    let selfClosing = false;
    const indent = lines[i].match(/^\s*/)[0].length;
    let j = i;
    for (; j < lines.length; j++) {
      const trimmed = lines[j].trimEnd();
      const atTagLevel = lines[j].match(/^\s*/)[0].length === indent;
      if (atTagLevel && trimmed.endsWith("/>")) selfClosing = true;
      const m = path == null ? lines[j].match(/path="([^"]+)"/) : null;
      if (m) path = m[1];
      if (atTagLevel && (trimmed.endsWith("/>") || trimmed.endsWith(">")))
        break;
    }
    if (path == null) continue;

    if (path === "index" || path === "*") continue;
    const resolved = path.startsWith("/")
      ? path
      : joinPath(stack[stack.length - 1] ?? "", path);
    routes.add(resolved);
    if (!selfClosing) stack.push(resolved);
  }
  return routes;
}

function joinPath(parent, child) {
  return `${parent.endsWith("/") ? parent.slice(0, -1) : parent}/${child}`;
}

// ---------------------------------------------------------------------------
// 1b. Module route extraction (src/modules/<name>/module.ts)
// ---------------------------------------------------------------------------

/**
 * Contents of a `key: [ … ]` / `key: { … }` literal in a module file. Brace
 * counting, since importing module.ts would need a DOM and i18n. Comments are
 * blanked first: an apostrophe in one would open a string.
 */
export function sliceBlock(source, key) {
  const text = blankComments(source);
  const start = text.search(new RegExp(`^\\s*${key}:\\s*[[{]`, "m"));
  if (start === -1) return null;
  const braceStart = text.slice(start).search(/[[{]/) + start;
  const open = text[braceStart];
  const close = open === "[" ? "]" : "}";
  let depth = 0;
  for (let i = braceStart; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      // Skip the string body: a path may contain nothing structural, but a
      // template literal can contain `${...}` braces that would unbalance us.
      const quote = ch;
      i++;
      while (i < text.length && text[i] !== quote) {
        if (text[i] === "\\") i++;
        i++;
      }
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return text.slice(braceStart + 1, i);
    }
  }
  return null;
}

/** All `path: "..."` values in a block, in source order. */
export function pathsIn(block) {
  return [...block.matchAll(/\bpath:\s*"([^"]*)"/g)].map((m) => m[1]);
}

/**
 * The nav item paths that are not absolute. The shell links them as written, so
 * `""` or `"settings"` leads nowhere.
 */
export function relativeNavPaths(moduleSource) {
  const navBlock = sliceBlock(moduleSource, "moduleNav");
  const itemsBlock = navBlock ? sliceBlock(navBlock, "items") : null;
  return (itemsBlock ? pathsIn(itemsBlock) : []).filter(
    (p) => !p.startsWith("/"),
  );
}

function moduleFiles() {
  const dir = join(SRC, "modules");
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const name of ["module.ts", "module.tsx"]) {
      const full = join(dir, entry.name, name);
      if (existsSync(full)) files.push([entry.name, full]);
    }
  }
  return files;
}

/**
 * Routes a module contributes, and the references its own registration
 * implies (nav items, launcher tile target).
 */
function readModules() {
  const routes = []; // { path, module }
  const references = new Set();
  // Modules whose nav has a "/settings" item reach their settings through the
  // module; no /settings/modules link is needed.
  const ownSettingsScreens = new Set();
  // Nav items written relative to the base: refused, never resolved.
  const relativeNav = [];

  for (const [name, file] of moduleFiles()) {
    const text = readFileSync(file, "utf8");
    for (const p of relativeNavPaths(text)) relativeNav.push(`${name}: "${p}"`);

    const navBlock = sliceBlock(text, "moduleNav");
    const basePath = navBlock
      ? (navBlock.match(/\bbasePath:\s*"([^"]*)"/)?.[1] ?? "").replace(
          /\/$/,
          "",
        )
      : null;

    // Nav items are references: ModuleShell renders each as a link.
    if (navBlock) {
      const itemsBlock = sliceBlock(navBlock, "items");
      for (const p of itemsBlock ? pathsIn(itemsBlock) : []) {
        if (!p.startsWith("/")) continue; // refused below, links nowhere
        references.add(p);
        if (p.endsWith("/settings")) ownSettingsScreens.add(name);
      }
    }

    const routesBlock = sliceBlock(text, "routes");
    const modulePaths = [];
    if (routesBlock) {
      // Index routes render at the module base path — that path is the one
      // that needs a link, and it is checked in its own right.
      for (const entry of routesBlock.split(/\},?\s*(?=\{)/)) {
        if (/\bindex:\s*true/.test(entry)) continue;
        for (const p of pathsIn(entry)) {
          if (!p.startsWith("/")) continue; // relative: mounted under a base
          modulePaths.push(p);
          routes.push({ path: p, module: name });
        }
      }
    }

    // The launcher tile and the module switcher link here — mirror of
    // resolveModuleTarget() in src/lib/moduleRegistry/resolveModuleTarget.ts.
    if (/^\s*launcher:\s*\{/m.test(text)) {
      const launcherBlock = sliceBlock(text, "launcher");
      const linkTo = launcherBlock?.match(/\blinkTo:\s*"([^"]*)"/)?.[1];
      const target = linkTo ?? basePath ?? modulePaths[0];
      if (target) references.add(target);
    }

    // `settingsSections` is deliberately not checked: one registry list both
    // mounts and links each section. `moduleNav` is hand-written, so `routes`
    // are checked.
  }

  return { routes, references, ownSettingsScreens, relativeNav };
}

/**
 * Addresses the app forwards from (`src/lib/legacyRedirects.tsx`), rendered from
 * a table, so `extractRoutes` misses them. The edge gate needs them: `/s/*` is
 * what a printed QR opens, the only route whose variable part takes slashes.
 */
function extractRedirectRoutes() {
  const file = resolve(SRC, "lib", "legacyRedirects.tsx");
  if (!existsSync(file)) return [];
  const text = readFileSync(file, "utf8");
  const settingsAt = text.indexOf("LEGACY_SETTINGS_REDIRECTS");
  const top = settingsAt === -1 ? text : text.slice(0, settingsAt);
  const settings = settingsAt === -1 ? "" : text.slice(settingsAt);
  const froms = (chunk) =>
    [...chunk.matchAll(/\bfrom:\s*"([^"]+)"/g)].map((match) => match[1]);
  return [
    ...froms(top).map((path) => joinPath("", path)),
    ...froms(settings).map((path) => joinPath("/settings", path)),
  ];
}

/**
 * The pages served without an account (each module's `public.ts`), reached from
 * outside by a sent link.
 */
export function publicPagePaths() {
  const dir = join(SRC, "modules");
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name, "public.ts");
    if (!entry.isDirectory() || !existsSync(file)) return [];
    const text = blankComments(readFileSync(file, "utf8"));
    const declared = text.matchAll(/\bpath:\s*"(\/public\/[^"]*)"/g);
    return [...declared].map((match) => match[1]);
  });
}

/**
 * Every route pattern the app serves. The edge gate uses it to prove no
 * web-server 404 rule answers one.
 */
export function routePaths() {
  return [
    ...new Set([
      ...extractRoutes(),
      ...readModules().routes.map((route) => route.path),
      ...extractRedirectRoutes(),
      ...publicPagePaths(),
    ]),
  ];
}

// ---------------------------------------------------------------------------
// 2. Reference collection
// ---------------------------------------------------------------------------

const REFERENCE_RES = [
  // JSX to= / href=. The optional brace matters: dynamic links are written
  // to={`/x/${id}`}.
  /\b(?:to|href)\s*=\s*\{?\s*(?:"([^"]+)"|`([^`]*)`)/g,
  // Data objects: to: "/x" / to: `/x${...}` (SettingsShell sidebar items)
  /\bto\s*:\s*(?:"([^"]+)"|`([^`]*)`)/g,
  // Programmatic: navigate("/x") / navigate(`/x${...}`)
  /\bnavigate\(\s*(?:"([^"]+)"|`([^`]*)`)/g,
  // Launcher action items: linkTo: "/x" — rendered as <Link to={item.linkTo}>
  /\blinkTo\s*[:=]\s*(?:"([^"]+)"|`([^`]*)`)/g,
];

// A `<Navigate to>` forwards, it is not a way in, so it is not a reference.
const NAVIGATE_ELEMENT_RE = /<Navigate\b[^>]*>/g;

/** Every route reference in one file's source. */
export function referencesIn(text) {
  text = text.replace(NAVIGATE_ELEMENT_RE, "");
  const refs = new Set();
  for (const re of REFERENCE_RES) {
    let m;
    while ((m = re.exec(text)) !== null) {
      const raw = m[1] ?? m[2];
      if (!raw || !raw.startsWith("/")) continue;
      refs.add(raw);
    }
  }
  return refs;
}

function collectReferences() {
  const refs = new Set();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "i18n" || entry.name === "__tests__") continue;
        walk(full);
      } else if (/\.(tsx?|jsx?)$/.test(entry.name)) {
        if (/\.(test|spec)\./.test(entry.name)) continue;
        for (const ref of referencesIn(readFileSync(full, "utf8"))) {
          refs.add(ref);
        }
      }
    }
  };
  walk(SRC);
  refs.delete(APP_TSX); // definitions, not references
  return refs;
}

// ---------------------------------------------------------------------------
// 3. Matching
// ---------------------------------------------------------------------------

function normalize(p) {
  return p.replace(/[?#].*$/, "").replace(/\/+$/, "");
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// `:id` in a route and `${item.id}` in a reference both mean "one segment". The
// route is always the pattern, never the reference: otherwise
// `/warehouse/documents/${doc.id}` would also cover `/warehouse/settings`.
const PLACEHOLDER_RE = /:[A-Za-z_][A-Za-z0-9_]*|\$\{[^}]*\}/g;

/** `/a/:id` and `/a/${x}` → /^\/a\/[^/]+$/ */
function toRegex(pattern) {
  let out = "";
  let last = 0;
  for (const m of pattern.matchAll(PLACEHOLDER_RE)) {
    out += escapeRe(pattern.slice(last, m.index)) + "[^/]+";
    last = m.index + m[0].length;
  }
  out += escapeRe(pattern.slice(last));
  return new RegExp(`^${out}$`);
}

/** Placeholders collapsed to a literal segment, so a pattern can match it. */
function literalize(pattern) {
  return pattern.replace(PLACEHOLDER_RE, "x");
}

export function isCovered(route, references) {
  const regex = toRegex(route);
  const normRoute = normalize(route);
  for (const ref of references) {
    const normRef = normalize(ref);
    if (regex.test(literalize(normRef))) return true;
    // Prefix reference: `` to={`/settings/`} `` + a path appended elsewhere.
    if (normRoute.startsWith(normRef) && normRef.endsWith("/")) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Parameterized route instances.
//
// One link would satisfy `/settings/modules/:name` for every module, so each
// instance needs its own. The set is every backend manifest with
// `has_settings_schema: true`; the frontend container mounts the backend tree
// read-only (same source as moduleGateNames.test.ts).
const SETTINGS_ROUTE = "/settings/modules/:name";
const BACKEND_MANIFESTS = resolve(ROOT, "..", "backend", "app", "modules");

/** Modules whose backend manifests declare a settings schema. */
export function settingsInstances() {
  if (!existsSync(BACKEND_MANIFESTS)) return [];
  const names = [];
  for (const entry of readdirSync(BACKEND_MANIFESTS, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifest = join(BACKEND_MANIFESTS, entry.name, "manifest.json");
    if (!existsSync(manifest)) continue;
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(manifest, "utf8"));
    } catch {
      continue;
    }
    if (parsed.has_settings_schema === true) {
      names.push(parsed.name ?? entry.name);
    }
  }
  return names.sort();
}

/**
 * Module-settings instances nothing leads to. Reached: a reference names the
 * instance, or a moduleNav item ends in "/settings" (recipes, equipment). Only
 * this route is checked per instance.
 */
export function settingsInstanceGaps(
  route,
  references,
  instances,
  ownSettingsScreens,
) {
  if (route !== SETTINGS_ROUTE) return [];
  const prefix = SETTINGS_ROUTE.replace(/:[^/]+$/, "");
  return instances
    .filter((name) => !ownSettingsScreens.has(name))
    .map((name) => `${prefix}${name}`)
    .filter((instance) => !references.has(instance));
}

/**
 * One report line. Instance reports are not keys of the owners map, so they name
 * no owner rather than `[undefined]`.
 */
export function unreachableLine(entry, owner) {
  return owner ? `  - ${entry}  [${owner}]` : `  - ${entry}`;
}

// ---------------------------------------------------------------------------
// Main
//
// Guarded so the test can import the module without running the CLI.
// ---------------------------------------------------------------------------

function main() {
  const args = process.argv.slice(2);
  const useBaseline = args.includes("--baseline");
  const writeBaseline = args.includes("--write-baseline");

  const staticRoutes = [...extractRoutes()].sort();
  const {
    routes: moduleRoutes,
    references: moduleReferences,
    ownSettingsScreens,
    relativeNav,
  } = readModules();

  if (relativeNav.length > 0) {
    console.error(
      `\n✗ moduleNav item path(s) not absolute (${relativeNav.length}):`,
    );
    for (const entry of relativeNav) console.error(`  - ${entry}`);
    console.error(
      "\nThe shell links a nav item exactly as written: give its full path" +
        ' (`/widgets`, not `""`).',
    );
    process.exit(1);
  }

  // Module and static routes are checked alike; `owner` only shapes the message.
  const owners = new Map(staticRoutes.map((r) => [r, "App.tsx"]));
  for (const { path, module } of moduleRoutes) {
    if (!owners.has(path)) owners.set(path, `module: ${module}`);
  }
  const routes = [...owners.keys()].sort();

  const references = collectReferences();
  for (const ref of moduleReferences) references.add(ref);

  const allowlisted = DEEPLINK_ALLOWLIST.filter((p) => routes.includes(p));
  // The "/" shell route is the app root (AppShell) — reachable by definition.
  const unreachable = routes
    .filter((r) => r !== "/")
    .filter((r) => !allowlisted.includes(r) && !isCovered(r, references));

  // Per-instance check of the parameterized settings route.
  const settingsRoute = routes.find((r) => r === SETTINGS_ROUTE);
  const instanceGaps = settingsRoute
    ? settingsInstanceGaps(
        settingsRoute,
        references,
        settingsInstances(),
        ownSettingsScreens,
      )
    : [];
  for (const gap of instanceGaps) {
    unreachable.push(
      `${gap} (module settings: no link names this module's instance)`,
    );
  }

  if (writeBaseline) {
    writeFileSync(
      BASELINE_PATH,
      JSON.stringify({ unreachable }, null, 2) + "\n",
    );
    console.log(
      `route baseline written: ${unreachable.length} unreachable route(s) → scripts/route-reachability-baseline.json`,
    );
    process.exit(0);
  }

  const baseline =
    useBaseline && existsSync(BASELINE_PATH)
      ? new Set(JSON.parse(readFileSync(BASELINE_PATH, "utf8")).unreachable)
      : new Set();
  const newUnreachable = unreachable.filter((r) => !baseline.has(r));
  const fixed = [...baseline].filter((r) => !unreachable.includes(r));

  console.log(
    `route-reachability: ${routes.length} route(s) ` +
      `(${staticRoutes.length} static, ${routes.length - staticRoutes.length} from modules), ` +
      `${references.size} reference(s), ${allowlisted.length} allowlisted deeplink(s), ` +
      `${unreachable.length} unreachable`,
  );

  if (newUnreachable.length > 0) {
    console.error(`\n✗ NEW unreachable route(s) (${newUnreachable.length}):`);
    for (const r of newUnreachable)
      console.error(unreachableLine(r, owners.get(r)));
    console.error(
      "\nAdd a nav entry / link referencing the route, remove the dead route," +
        " or — only for genuine external entry points — add it to" +
        " DEEPLINK_ALLOWLIST with a comment.",
    );
    process.exit(1);
  }
  if (fixed.length > 0) {
    console.log(
      `✓ no new unreachable routes (${fixed.length} became reachable since baseline — run --write-baseline to refresh).`,
    );
  } else {
    console.log("✓ no new unreachable routes");
  }
  process.exit(0);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
