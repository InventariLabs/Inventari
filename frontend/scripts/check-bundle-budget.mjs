#!/usr/bin/env node
/**
 * The bundle size budget — a tripwire for a large jump in what a reader
 * downloads. This script reads `dist/` the way a browser does — index.html,
 * then the closure of its static imports — and fails when a paid path
 * outgrows its limit:
 *
 *   initial      — index.html plus the closure of the entry chunk.
 *   signIn       — what a page reached without an account downloads before it
 *                  renders, short of the page's own chunk: initial, the App
 *                  tree's closure and the reader's core translations.
 *   appFirstPaint — the signed-in start: signIn plus, in the reader's
 *                  language, the catalog of each module the measured
 *                  organization has on (`modules` in phone-budget.json). No
 *                  other module's catalog is downloaded, so none is priced;
 *                  the report adds what every module on would cost.
 *
 * A reader pays for one language, their own. English is the fallback and is
 * fetched only when a key misses, so a non-English reader does not pay for
 * it; the report prints both readers' figures, and a budget covers the
 * heavier one.
 *
 * The limits live in phone-budget.json (`startKiB`, and `budget.jsKiB` per
 * screen), each set HEADROOM_KIB above what the build weighed. At that
 * distance a sentence, a language or a module stays green, and what reaches a
 * limit is worth a look: a static import that walks a large dependency into
 * the start, or many small additions since the limit was set.
 *
 *   node scripts/check-bundle-budget.mjs           # judge dist/
 *   node scripts/check-bundle-budget.mjs --write   # set every limit from dist/
 *
 * `--write` is what `make raise-phone-budget` ends with, after the phone
 * measurement. The gate runs in `build:check`, not in `npm run build`: a size
 * limit is a review signal, not a reason to stop a production image.
 */
import { readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const budgetFile = join(root, "scripts", "phone-budget.json");

/**
 * The room a limit leaves above the measured size, in KiB of gzip: about an
 * eighth of a second on the phone profile, less than a load time there moves
 * from one run to the next.
 */
const HEADROOM_KIB = 25;

/**
 * The phone budget, per screen: what a reader on a mid Android over slow 4G
 * downloads for each core screen, in KiB of gzip. `phone-budget.json` holds
 * the limits and the recorded measurement beside them; the load-time
 * half of it is enforced by `npm run perf:phone`, which needs a running stack
 * and a browser (`make check-frontend` runs it). The bytes need neither, so
 * they are checked here, on every build, from what `dist/` holds.
 */
const PHONE_BUDGET = JSON.parse(readFileSync(budgetFile, "utf8"));

const KIB = 1024;
const kib = (bytes) => bytes / KIB;
const gz = (file) => kib(gzipSync(readFileSync(file)).length);

if (!existsSync(join(dist, "index.html"))) {
  console.error(
    `check-bundle-budget: ${dist}/index.html not found — build first.`,
  );
  process.exit(2);
}

const distDir = join(dist, "assets");
const html = readFileSync(join(dist, "index.html"), "utf8");

// The assets a browser must fetch with index.html before anything renders.
const initialRefs = [
  ...[...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]),
  ...[
    ...html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+)"/g),
  ].map((m) => m[1]),
  ...[...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map(
    (m) => m[1],
  ),
];

// Chunk files import each other with relative specifiers; follow them to the
// full static closure of whatever the browser was handed.
function closure(refs) {
  const seen = new Set();
  const queue = refs.map((ref) => ref.replace(/^\/+/, ""));
  while (queue.length > 0) {
    const ref = queue.pop();
    if (seen.has(ref) || !ref.endsWith(".js")) continue;
    if (!existsSync(join(dist, ref))) continue;
    seen.add(ref);
    const source = readFileSync(join(dist, ref), "utf8");
    for (const match of source.matchAll(
      /(?:from|import)\s*\(?\s*["'](\.[^"']+\.js)["']/g,
    )) {
      queue.push(join(dirname(ref), match[1]));
    }
  }
  return [...seen].sort();
}

const initialFiles = closure(initialRefs);

// The App tree: lazy-loaded behind sign-in, paid at the app's first paint.
// Vite names the chunk after the module — App-<hash>.js.
const appChunk = readdirSync(distDir).find((name) =>
  /^App-[\w-]+\.js$/.test(name),
);
if (!appChunk) {
  console.error(
    "check-bundle-budget: no App-*.js chunk in dist/assets — unexpected build shape.",
  );
  process.exit(2);
}
const appFiles = closure([`assets/${appChunk}`]);

// One language's files are fetched before the first render: the reader's own.
// The core's chunk is what every page waits for; the signed-in application
// waits for the catalogs of the modules switched on, one chunk each
// (vite.config.ts names both).
const coreKib = {};
const moduleKib = {};
for (const name of readdirSync(distDir)) {
  const core = name.match(/^i18n-core-([a-z]{2,3})-.+\.js$/);
  if (core) {
    coreKib[core[1]] = (coreKib[core[1]] ?? 0) + gz(join(distDir, name));
  }
  // A module's name has no hyphen; the hash after it may.
  const own = name.match(/^i18n-module-([a-z]{2,3})-([a-z0-9_]+)-.+\.js$/);
  if (own) {
    const [, language, module] = own;
    moduleKib[module] ??= {};
    moduleKib[module][language] = gz(join(distDir, name));
  }
}
if (Object.keys(coreKib).length === 0) {
  console.error(
    "check-bundle-budget: no i18n-core-*.js chunk in dist/assets — unexpected build shape.",
  );
  process.exit(2);
}
// Modules ship catalogs too; without them in chunks, the two starts would be
// priced the same and the split this script measures would have been undone.
if (Object.keys(moduleKib).length === 0) {
  console.error(
    "check-bundle-budget: no i18n-module-*.js chunk in dist/assets — unexpected build shape.",
  );
  process.exit(2);
}
// A name that matches no chunk would be priced at nothing and pass.
const measuredModules = PHONE_BUDGET.modules ?? [];
const unknownModules = measuredModules.filter((name) => !moduleKib[name]);
if (measuredModules.length === 0 || unknownModules.length > 0) {
  console.error(
    "check-bundle-budget: `modules` in phone-budget.json has to name the " +
      "modules the measured organization has on" +
      (unknownModules.length > 0
        ? `; no i18n-module-*.js chunk for ${unknownModules.join(", ")}.`
        : "."),
  );
  process.exit(2);
}

const initialKib = initialFiles.reduce((sum, f) => sum + gz(join(dist, f)), 0);
const appOnlyKib = appFiles
  .filter((f) => !initialFiles.includes(f))
  .reduce((sum, f) => sum + gz(join(dist, f)), 0);

// A start's price for the English reader and for the worst other one: not the
// single heaviest file, but the language whose files together cost the most.
function startKib(modules) {
  const priced = (language) =>
    initialKib +
    appOnlyKib +
    (coreKib[language] ?? 0) +
    modules.reduce((sum, name) => sum + (moduleKib[name][language] ?? 0), 0);
  const english = priced("en");
  const [language, other] = Object.keys(coreKib)
    .filter((code) => code !== "en")
    .map((code) => [code, priced(code)])
    .sort((a, b) => b[1] - a[1])[0] ?? ["en", english];
  return { english, language, other, worst: Math.max(english, other) };
}
const signIn = startKib([]);
const signedIn = startKib(measuredModules);
const everyModule = Object.keys(moduleKib);
const allOn = startKib(everyModule);

// A screen's price is the start that leads to it — `signedOut` screens in
// phone-budget.json take the sign-in one, plus the catalogs of the modules the
// screen names in `catalogs`, since a page without an account loads its own
// module's texts and no other's — plus the closure of its own lazy chunks: the
// part nothing else on the way in had already paid for.
const chunkNamed = (prefix) =>
  readdirSync(distDir).find((name) =>
    new RegExp(`^${prefix}-[\\w-]+\\.js$`).test(name),
  );
const screenKib = {};
const screenErrors = [];
for (const [screen, { chunks, signedOut, catalogs }] of Object.entries(
  PHONE_BUDGET.screens,
)) {
  const paid = new Set([...initialFiles, ...appFiles]);
  let own = 0;
  for (const prefix of chunks) {
    const chunk = chunkNamed(prefix);
    if (!chunk) {
      screenErrors.push(`${screen}: no ${prefix}-*.js chunk in dist/assets`);
      continue;
    }
    for (const file of closure([`assets/${chunk}`])) {
      if (paid.has(file)) continue;
      paid.add(file);
      own += gz(join(dist, file));
    }
  }
  const unpriced = (catalogs ?? []).filter((name) => !moduleKib[name]);
  if (unpriced.length > 0) {
    screenErrors.push(`${screen}: no catalog chunk for ${unpriced.join(", ")}`);
  }
  screenKib[screen] =
    (signedOut
      ? startKib((catalogs ?? []).filter((n) => moduleKib[n]))
      : signedIn
    ).worst + own;
}

const totals = {
  initial: initialKib,
  signIn: signIn.worst,
  appFirstPaint: signedIn.worst,
};

const fail = (status, message) => {
  console.error(`\ncheck-bundle-budget: ${message}`);
  process.exit(status);
};

// A screen whose chunk is gone would be weighed short, so it sets no limit.
if (process.argv.includes("--write")) {
  if (screenErrors.length > 0) fail(1, `${screenErrors.join("; ")}.`);
  const limit = (value) => Math.ceil(value + HEADROOM_KIB);
  PHONE_BUDGET.startKiB = Object.fromEntries(
    Object.entries(totals).map(([name, value]) => [name, limit(value)]),
  );
  for (const [screen, value] of Object.entries(screenKib)) {
    PHONE_BUDGET.screens[screen].budget.jsKiB = limit(value);
  }
  writeFileSync(budgetFile, `${JSON.stringify(PHONE_BUDGET, null, 2)}\n`);
  console.log(
    `check-bundle-budget: every size limit set ${HEADROOM_KIB} KiB above this build in scripts/phone-budget.json.`,
  );
  process.exit(0);
}

// A limit that is missing compares as never exceeded, so it is an error.
const unlimited = Object.keys(totals).filter(
  (name) => typeof PHONE_BUDGET.startKiB?.[name] !== "number",
);
if (unlimited.length > 0) {
  fail(2, `phone-budget.json has no startKiB limit for ${unlimited.join(", ")}.`);
}

const breaches = [];
const report = (label, value, budget) => {
  const over = !(value <= budget);
  if (over) {
    breaches.push(`${label} ${value.toFixed(1)} > ${budget} KiB gz`);
  }
  console.log(
    `  ${over ? "OVER" : "ok  "}  ${label.padEnd(16)} ${value.toFixed(1).padStart(7)} KiB gz  (budget ${budget})`,
  );
};

console.log("check-bundle-budget:");
for (const [name, value] of Object.entries(totals)) {
  report(name, value, PHONE_BUDGET.startKiB[name]);
}
const readers = ({ english, language, other }) =>
  `English ${english.toFixed(1)} KiB gz; ${language} ${other.toFixed(1)} KiB gz`;
console.log(`         sign-in, one language per reader: ${readers(signIn)}`);
console.log(
  `         signed in, one language per reader: ${readers(signedIn)}`,
);
console.log(
  `         signed in with all ${everyModule.length} module catalogs ` +
    `instead of ${measuredModules.length}: ${readers(allOn)}`,
);
console.log(
  `         App chunk ${appChunk} adds ${appOnlyKib.toFixed(1)} KiB gz over initial`,
);

console.log(
  "  phone budget, JS per screen (first paint + the screen's chunks):",
);
for (const [screen, kibValue] of Object.entries(screenKib)) {
  report(screen, kibValue, PHONE_BUDGET.screens[screen].budget.jsKiB);
}

if (breaches.length > 0 || screenErrors.length > 0) {
  const tooHeavy =
    breaches.length === 0
      ? ""
      : `

A limit sits about ${HEADROOM_KIB} KiB above what was measured when it was set, far more than a
sentence, a language or a module adds. So either this change brings something
large into the start or into a screen (most often a static import that could be
a lazy one), or many small additions have used the room up. A worker on a phone
with a weak signal waits for every byte of it.

To see which, run \`npm run build:check\` on the base branch too and compare the
figures. If the growth is meant, or you cannot tell where it comes from, say so
in the pull request: a maintainer decides about new limits, you do not have to.`;
  fail(1, `${[...screenErrors, ...breaches].join("; ")}.${tooHeavy}`);
}
