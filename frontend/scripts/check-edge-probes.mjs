#!/usr/bin/env node
/**
 * nginx's scanner-probe 404 rules run before the SPA fallback, so they must not
 * answer an application route or a built file.
 *
 * Reads every regex location with `return 404;` from frontend/nginx.conf, in
 * file order (first match wins), and matches it against the route table of
 * check-route-reachability.mjs and every file of `dist/`. Runs after the build
 * in `make check-frontend`; with no build it fails rather than skips.
 *
 * A route also serves typed text (a code can end `.old` or hold `~`), so every
 * variable segment needs an example in `TEXT_VALUES` or its param in
 * `ID_PARAMS`, else the gate refuses it.
 *
 * Usage: node scripts/check-edge-probes.mjs [--dist <dir>]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

import { routePaths } from "./check-route-reachability.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const NGINX = resolve(ROOT, "nginx.conf");
const DIST = resolve(ROOT, "dist");

const LOCATION_HEAD = /^\s*location\s+(~[*]?)\s+(\S+)\s*\{/;
const RETURN_404 = /^\s*return\s+404;\s*$/;

/**
 * An example value for every route whose variable part is typed text (a label or
 * document code, a `*` splat), which can end `.old`, hold `~` or read like
 * `VALVE.CGI2`. `main` refuses a text route with no row.
 */
export const TEXT_VALUES = [
  // The address a printed QR opens (backend core/scan_links.py; the `s/*`
  // redirect in src/lib/legacyRedirects.tsx answers it).
  { route: "/s/*", value: "RACK-7.OLD" },
  // The address the first stickers opened (printing/module.ts).
  { route: "/labels/scan/:code", value: "PALLET~" },
];

/**
 * Params whose value is always generated, so no edge rule can take the address.
 * List one only when every route using the name holds such a value; typed values
 * belong in `TEXT_VALUES`.
 */
export const ID_PARAMS = [
  // A UUID, or an integer primary key.
  "id",
  "orderId",
  "recipeId",
  "zoneId",
  "locationId",
  // Minted by the backend: invitation code (letters and digits,
  // _org_membership.py) and reset JWT (letters, digits, `-`, `_`; its
  // dot-separated parts are far longer than any extension a rule names).
  "token",
  // A module's name, `^[a-z][a-z0-9_]*$` (backend module_manifest_schema.py).
  "name",
];

/**
 * `:name` and its optional `?` opening a segment. React Router allows `-` and a
 * suffix (`:sku.pdf`), so only the start is anchored.
 */
const PARAM = /^:([\w-]+)\??/;

/**
 * Whether a route has a variable segment not known to hold an id; a `*` splat
 * never does.
 */
export function carriesText(route) {
  return route.split("/").some((segment) => {
    if (segment === "*") return true;
    const param = PARAM.exec(segment);
    return param !== null && !ID_PARAMS.includes(param[1]);
  });
}

/** The address a `TEXT_VALUES` row serves, its variable part set to the value. */
export function exampleAddress({ route, value }) {
  return route
    .split("/")
    .map((segment) =>
      segment === "*" ? value : segment.replace(PARAM, () => value),
    )
    .join("/");
}

/**
 * Regex locations in file order, with whether the body is just `return 404;`.
 * Brace counting over lines, so a nested block does not end the scan.
 */
export function regexLocations(nginxText) {
  const lines = nginxText.split("\n").map((line) => line.split("#", 1)[0]);
  const locations = [];
  let index = 0;
  while (index < lines.length) {
    const head = LOCATION_HEAD.exec(lines[index]);
    if (!head) {
      index += 1;
      continue;
    }
    let depth = (lines[index].match(/{/g) ?? []).length;
    depth -= (lines[index].match(/}/g) ?? []).length;
    const body = depth <= 0 ? [inlineBody(lines[index])] : [];
    while (index < lines.length - 1 && depth > 0) {
      index += 1;
      depth += (lines[index].match(/{/g) ?? []).length;
      depth -= (lines[index].match(/}/g) ?? []).length;
      body.push(depth > 0 ? lines[index] : inlineBody(lines[index]));
    }
    locations.push({
      pattern: head[2],
      ignoreCase: head[1] === "~*",
      notFound: isNotFound(body),
    });
    index += 1;
  }
  return locations;
}

/** The text between the braces of a one-line block, without the closing brace. */
function inlineBody(line) {
  const open = line.indexOf("{");
  return open === -1 ? "" : line.slice(open + 1).split("}", 1)[0];
}

/** Whether the only statement of a location body is `return 404;`. */
function isNotFound(body) {
  const statements = body.map((line) => line.trim()).filter(Boolean);
  return statements.length === 1 && RETURN_404.test(statements[0]);
}

/**
 * Paths whose first matching regex location answers 404, with the rule. A
 * pattern JavaScript cannot compile is reported: an unmeasured rule must not
 * pass.
 */
export function blockedPaths(locations, paths) {
  const blocked = [];
  const broken = new Set();
  const compiled = locations.map((location) => {
    try {
      return new RegExp(location.pattern, location.ignoreCase ? "i" : "");
    } catch {
      broken.add(location.pattern);
      return null;
    }
  });
  for (const path of paths) {
    const match = compiled.findIndex((regex) => regex?.test(path) === true);
    if (match !== -1) {
      const location = locations[match];
      if (location.notFound) blocked.push({ path, pattern: location.pattern });
    }
  }
  return { blocked, broken: [...broken] };
}

/** Every file of `dir` as the URI the Web server serves it at. */
export function builtFiles(dir, base = dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...builtFiles(full, base));
    else if (entry.isFile()) {
      files.push(`/${relative(base, full).split(sep).join("/")}`);
    }
  }
  return files;
}

function main() {
  const distAt = process.argv.indexOf("--dist");
  const dist = distAt === -1 ? DIST : resolve(process.argv[distAt + 1]);
  const locations = regexLocations(readFileSync(NGINX, "utf8"));
  const refusals = locations.filter((location) => location.notFound);
  if (refusals.length === 0) {
    console.error(
      "edge-probes: nginx.conf has no regex location that answers 404; the " +
        "scanner-probe rules the edge promises are missing",
    );
    return 1;
  }
  if (!existsSync(join(dist, "index.html"))) {
    console.error(
      `edge-probes: ${dist}/index.html not found — build first ` +
        "(`npm run build`, or `make check-frontend` which builds before it gates).",
    );
    return 1;
  }

  const routes = routePaths();
  const files = builtFiles(dist);
  const examples = TEXT_VALUES.map((entry) => ({
    ...entry,
    address: exampleAddress(entry),
  }));
  const missing = routes.filter(
    (route) =>
      carriesText(route) && !TEXT_VALUES.some((entry) => entry.route === route),
  );
  const stale = TEXT_VALUES.filter((entry) => !routes.includes(entry.route));
  const routeByAddress = new Map(
    examples.map((entry) => [entry.address, entry.route]),
  );
  const { blocked, broken } = blockedPaths(locations, [
    ...routes,
    ...files,
    ...routeByAddress.keys(),
  ]);

  console.log(
    `edge-probes: ${refusals.length} 404 rule(s), ${routes.length} route(s), ` +
      `${files.length} built file(s), ${examples.length} data value(s)`,
  );
  if (broken.length > 0) {
    console.error(
      `\n✗ regex location(s) this gate cannot read as a JavaScript pattern: ${broken.join(", ")}`,
    );
  }
  if (missing.length > 0) {
    console.error(
      `\n✗ route(s) with a variable segment that is not an id and that have ` +
        `no example value (${missing.length}):`,
    );
    for (const route of missing) console.error(`  - ${route}`);
    console.error(
      "\nAdd a row to TEXT_VALUES in scripts/check-edge-probes.mjs: an address " +
        "the application prints is not measured until its value is known. Only " +
        "a param that holds a generated id belongs in ID_PARAMS instead.",
    );
  }
  if (stale.length > 0) {
    console.error(
      `\n✗ example value(s) for a route the application no longer serves (${stale.length}):`,
    );
    for (const { route } of stale) console.error(`  - ${route}`);
    console.error("\nRemove the row from TEXT_VALUES, or restore the route.");
  }
  if (blocked.length > 0) {
    console.error(
      `\n✗ ${blocked.length} address(es) the application serves are answered 404 by the edge:`,
    );
    for (const { path, pattern } of blocked) {
      const route = routeByAddress.get(path);
      console.error(
        route
          ? `  ${path}  (${route})  ←  ${pattern}`
          : `  ${path}  ←  ${pattern}`,
      );
    }
    console.error(
      "\nRename the route or the file, or narrow the rule in frontend/nginx.conf so " +
        "it no longer covers an address the application serves.",
    );
  }
  const failed =
    missing.length > 0 ||
    stale.length > 0 ||
    blocked.length > 0 ||
    broken.length > 0;
  return failed ? 1 : 0;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  process.exitCode = main();
}
