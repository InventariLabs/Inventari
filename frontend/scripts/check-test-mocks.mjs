#!/usr/bin/env node
/**
 * check-test-mocks.mjs
 *
 * A unit test answers API calls from MSW handlers and replaces imports with
 * `vi.mock`. Neither one checks that what it stands in for exists, so a test can
 * prove the code against an API nobody serves or a function nobody exports.
 *
 * Two passes over every test file under src/:
 *
 *   routes   each `http.<method>(path)` names a method and path of the generated
 *            schema (src/types/api-generated.ts) or of a module under
 *            ../examples/. The path is read as MSW reads it: `:name` is a
 *            route parameter, `*` is any run of characters, the query is
 *            ignored. A `${…}` the script cannot read is any one segment; a path
 *            that is a variable through and through is not compared.
 *   mocks    each `vi.mock` target resolves, and each name its factory returns
 *            is an export of the target (not checked for packages).
 *
 * No baseline: a finding is corrected.
 *
 * Exit: 0 clean, 1 findings, 2 nothing could be checked.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const SRC = resolve(ROOT, "src");
const SCHEMA = resolve(SRC, "types/api-generated.ts");
const EXTENSIONS = [".ts", ".tsx", ".js", ".mjs", ".json"];
const METHODS = new Set([
  "get",
  "put",
  "post",
  "delete",
  "patch",
  "head",
  "options",
  "all",
]);
/** A part of a path the script cannot read: it stands for one segment. */
const UNKNOWN = "\u0000";
const PARAM = "\u0001";

/** `[{ path, methods }]` from the `paths` interface openapi-typescript writes. */
function readRoutes(schema) {
  const routes = [];
  let inside = false;
  let route = null;
  for (const line of schema.split("\n")) {
    if (line.startsWith("export interface paths")) inside = true;
    else if (inside && line === "}") break;
    if (!inside) continue;
    const path = /^ {4}"(\/.*)": \{$/.exec(line);
    if (path) {
      route = { path: path[1], methods: new Set() };
      routes.push(route);
      continue;
    }
    const method = /^ {8}(get|put|post|delete|patch|head|options): /.exec(line);
    if (method && route) route.methods.add(method[1]);
  }
  return routes;
}

/** The routes of the example modules, which no stack's schema holds. */
function readExampleRoutes(repo) {
  const examples = join(repo, "examples");
  if (!existsSync(examples)) return [];
  return readdirSync(examples).flatMap((name) => {
    const router = join(examples, name, "backend", "router.py");
    if (!existsSync(router)) return [];
    const declared = readFileSync(router, "utf8").matchAll(
      /@router\.(get|put|post|delete|patch)\(\s*['"]([^'"]*)['"]/g,
    );
    return [...declared].map(([, method, path]) => ({
      path: `/api/v1/${name.replaceAll("_", "-")}${path}`,
      methods: new Set([method]),
    }));
  });
}

const sources = new Map();
function parse(file) {
  let sf = sources.get(file);
  if (!sf) {
    sf = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    sources.set(file, sf);
  }
  return sf;
}

/** The file a `@/` or relative specifier names, `null` if none, `undefined` for a package. */
function resolveLocal(spec, from) {
  let base;
  if (spec.startsWith("@/")) base = join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(from), spec);
  else return undefined;
  const candidates = [
    base,
    ...EXTENSIONS.map((ext) => base + ext),
    ...EXTENSIONS.map((ext) => join(base, `index${ext}`)),
  ];
  return candidates.find((c) => existsSync(c) && statSync(c).isFile()) ?? null;
}

function packageExists(spec) {
  if (spec.startsWith("node:") || spec.startsWith("virtual:")) return true;
  const parts = spec.split("/");
  const name = parts.slice(0, spec.startsWith("@") ? 2 : 1).join("/");
  return existsSync(join(ROOT, "node_modules", name, "package.json"));
}

function walkNodes(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walkNodes(child, visit));
}

/* ---------- the value of a path expression ---------- */

/** The declaration `name` refers to at `at`: a `const`, a parameter or an import. */
function declarationOf(name, at) {
  for (let scope = at; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope)) {
      const parameter = scope.parameters.find((p) => bindsName(p.name, name));
      if (parameter) return parameter;
    }
    const statements =
      ts.isSourceFile(scope) || ts.isBlock(scope) ? scope.statements : [];
    for (const statement of statements) {
      if (ts.isVariableStatement(statement)) {
        const found = statement.declarationList.declarations.find((d) =>
          bindsName(d.name, name),
        );
        if (found) return found;
      } else if (ts.isImportDeclaration(statement)) {
        const bindings = statement.importClause?.namedBindings;
        if (!bindings || !ts.isNamedImports(bindings)) continue;
        const found = bindings.elements.find((e) => e.name.text === name);
        if (found) return found;
      }
    }
  }
  return null;
}

function bindsName(binding, name) {
  if (ts.isIdentifier(binding)) return binding.text === name;
  return binding.elements.some(
    (e) => !ts.isOmittedExpression(e) && bindsName(e.name, name),
  );
}

/** Every string `node` can be; `UNKNOWN` marks what cannot be read. */
function valuesOf(node, file, depth = 0) {
  if (depth > 6) return [UNKNOWN];
  const next = (child, from = file) => valuesOf(child, from, depth + 1);
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (
    ts.isAsExpression(node) ||
    ts.isParenthesizedExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node)
  )
    return next(node.expression);
  if (ts.isTemplateExpression(node)) {
    let out = [node.head.text];
    for (const span of node.templateSpans) {
      const holes = next(span.expression);
      out = out.flatMap((head) =>
        holes.map((hole) => head + hole + span.literal.text),
      );
    }
    return out;
  }
  if (ts.isConditionalExpression(node))
    return [...next(node.whenTrue), ...next(node.whenFalse)];
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const right = next(node.right);
    return next(node.left).flatMap((a) => right.map((b) => a + b));
  }
  if (ts.isIdentifier(node)) {
    const declaration = declarationOf(node.text, node);
    if (!declaration) return [UNKNOWN];
    if (ts.isImportSpecifier(declaration)) {
      const spec = declaration.parent.parent.parent.moduleSpecifier.text;
      const target = resolveLocal(spec, file);
      if (!target) return [UNKNOWN];
      const exported = (declaration.propertyName ?? declaration.name).text;
      const sf = parse(target);
      const found = declarationOf(exported, sf);
      return found?.initializer && ts.isIdentifier(found.name)
        ? next(found.initializer, target)
        : [UNKNOWN];
    }
    if (
      ts.isVariableDeclaration(declaration) &&
      ts.isIdentifier(declaration.name) &&
      declaration.initializer &&
      declaration.parent.flags & ts.NodeFlags.Const
    )
      return next(declaration.initializer);
  }
  return [UNKNOWN];
}

/* ---------- MSW handlers ---------- */

/** Local names `http` from "msw" goes by in this file. */
function mswNames(sf) {
  const names = new Set();
  for (const statement of sf.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      statement.moduleSpecifier.text !== "msw"
    )
      continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const e of bindings.elements)
      if ((e.propertyName ?? e.name).text === "http") names.add(e.name.text);
  }
  return names;
}

/** `null` for a URL on another host, else the path without origin and query. */
function pathOf(value) {
  const url = /^(?:https?|wss?):\/\/([^/]*)(.*)$/.exec(value);
  if (url && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(url[1])) return null;
  return (url ? url[2] : value).replace(/\?.*$/, "");
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One segment of a handler as a test of one segment of a route: its cost, or `null`. */
function segmentTest(written) {
  if (written.startsWith(":"))
    return (segment) => (segment === PARAM ? 0 : null);
  if (written === UNKNOWN) return (segment) => (segment === PARAM ? 0 : 1);
  const source = written
    .split(/(\*|\u0000)/)
    .map((part) => (part === "*" || part === UNKNOWN ? ".*" : escape(part)))
    .join("");
  const pattern = new RegExp(`^${source}$`);
  // A written id stands where the route has a parameter.
  return (segment) =>
    segment === PARAM ? written && 1 : pattern.test(segment) ? 0 : null;
}

/**
 * How well a handler's path answers a request for a route: `null` not at all,
 * else the number of places where a written id meets a parameter or an unread
 * part meets a fixed segment. A `:name` meets a parameter only. The first
 * segment written after a leading `*` must be a fixed segment of the route, or
 * two written words would answer any route ending in two parameters.
 */
function pathMatcher(handler) {
  // `/api/v1${path}`: what follows the prefix is the whole rest of the route.
  const have = handler.replace(/(\/v1)\u0000$/, "$1/*").split("/");
  const tests = have.map((s) => (s === "*" ? null : segmentTest(s)));
  const anchor = have[0] === "*" ? 1 : -1;
  return ({ segments }) => {
    const cost = (i, j) => {
      if (i === have.length) return j === segments.length ? 0 : null;
      if (have[i] === "*") {
        let best = null;
        for (let next = j + 1; next <= segments.length; next++) {
          const rest = cost(i + 1, next);
          if (rest !== null && (best === null || rest < best)) best = rest;
        }
        return best;
      }
      if (j === segments.length || (i === anchor && segments[j] === PARAM))
        return null;
      const here = tests[i](segments[j]);
      if (typeof here !== "number") return null;
      const rest = cost(i + 1, j + 1);
      return rest === null ? null : here + rest;
    };
    return cost(0, 0);
  };
}

/** A route as `pathMatcher` reads it: its parameters as a marker no mock writes. */
function compileRoute({ path, methods }) {
  return {
    path,
    methods,
    segments: path.replace(/\{[^}]*\}/g, PARAM).split("/"),
  };
}

const servedBy = new Map();
/** The routes a path answers, only those it answers most literally. */
function routesServing(path, routes) {
  let served = servedBy.get(path);
  if (!served) {
    const cost = pathMatcher(path);
    let best = Infinity;
    served = [];
    for (const route of routes) {
      const c = cost(route);
      if (c === null || c > best) continue;
      if (c < best) served = [];
      best = c;
      served.push(route);
    }
    servedBy.set(path, served);
  }
  return served;
}

function checkHandlers(file, sf, routes, findings) {
  const names = mswNames(sf);
  if (names.size === 0) return 0;
  let count = 0;
  walkNodes(sf, (node) => {
    if (!ts.isCallExpression(node) || node.arguments.length === 0) return;
    const callee = node.expression;
    if (
      !(
        ts.isPropertyAccessExpression(callee) ||
        ts.isElementAccessExpression(callee)
      ) ||
      !ts.isIdentifier(callee.expression) ||
      !names.has(callee.expression.text)
    )
      return;
    // `http[verb](…)` can be any method: only its path is compared.
    const method = ts.isPropertyAccessExpression(callee)
      ? callee.name.text
      : "all";
    if (!METHODS.has(method)) return;
    count++;
    for (const value of valuesOf(node.arguments[0], file)) {
      const path = pathOf(value);
      // Nothing written to compare: the whole path is a variable.
      if (path === null || !/[a-z]/i.test(path)) continue;
      const served = routesServing(path, routes);
      if (served.some((r) => method === "all" || r.methods.has(method)))
        continue;
      const shown = path.replaceAll(UNKNOWN, "${…}");
      findings.push({
        file,
        line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        message: served.length
          ? `http.${method}("${shown}"): the API takes ${[
              ...new Set(served.flatMap((r) => [...r.methods])),
            ]
              .join(", ")
              .toUpperCase()} there`
          : `http.${method}("${shown}"): no such route`,
      });
    }
  });
  return count;
}

/* ---------- vi.mock ---------- */

const exportsOfFile = new Map();
/** Names a local module exports; `null` when one of its `export *` cannot be read. */
function exportsOf(file) {
  if (exportsOfFile.has(file)) return exportsOfFile.get(file);
  if (file.endsWith(".json")) return null;
  const names = new Set();
  exportsOfFile.set(file, names);
  let complete = true;
  for (const statement of parse(file).statements) {
    const modifiers = ts.canHaveModifiers(statement)
      ? (ts.getModifiers(statement) ?? [])
      : [];
    const exported = modifiers.some(
      (m) => m.kind === ts.SyntaxKind.ExportKeyword,
    );
    if (ts.isExportAssignment(statement)) names.add("default");
    else if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      if (clause && ts.isNamedExports(clause))
        for (const e of clause.elements) names.add(e.name.text);
      else if (clause) names.add(clause.name.text);
      else {
        const target = resolveLocal(statement.moduleSpecifier.text, file);
        const more = target ? exportsOf(target) : null;
        if (!more) complete = false;
        else for (const n of more) if (n !== "default") names.add(n);
      }
    } else if (exported) {
      if (modifiers.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword))
        names.add("default");
      else if (ts.isVariableStatement(statement))
        for (const d of statement.declarationList.declarations)
          addBindings(d.name, names);
      else if (statement.name) names.add(statement.name.text);
    }
  }
  if (!complete) exportsOfFile.set(file, null);
  return complete ? names : null;
}

function addBindings(binding, names) {
  if (ts.isIdentifier(binding)) names.add(binding.text);
  else
    for (const e of binding.elements)
      if (!ts.isOmittedExpression(e)) addBindings(e.name, names);
}

/** The expressions a factory returns, not those of the functions inside it. */
function returned(factory) {
  if (!ts.isBlock(factory.body)) return [factory.body];
  const out = [];
  const visit = (node) => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression)
      out.push(node.expression);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(factory.body, visit);
  return out;
}

/** `[{ name, node }]` of the properties an expression is written to have. */
function propertiesOf(node, depth = 0) {
  if (depth > 4) return [];
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node)
  )
    return propertiesOf(node.expression, depth + 1);
  if (ts.isIdentifier(node)) {
    const declaration = declarationOf(node.text, node);
    return declaration?.initializer && ts.isVariableDeclaration(declaration)
      ? propertiesOf(declaration.initializer, depth + 1)
      : [];
  }
  if (!ts.isObjectLiteralExpression(node)) return [];
  return node.properties.flatMap((property) => {
    const name = property.name;
    if (!name || !(ts.isIdentifier(name) || ts.isStringLiteralLike(name)))
      return [];
    return [{ name: name.text, node: property }];
  });
}

function checkMocks(file, sf, findings) {
  let count = 0;
  walkNodes(sf, (node) => {
    if (
      !ts.isCallExpression(node) ||
      !ts.isPropertyAccessExpression(node.expression) ||
      !ts.isIdentifier(node.expression.expression) ||
      node.expression.expression.text !== "vi" ||
      !["mock", "doMock"].includes(node.expression.name.text)
    )
      return;
    let [target, factory] = node.arguments;
    // `vi.mock(import("…"), …)` is the typed form of the same call.
    if (
      target &&
      ts.isCallExpression(target) &&
      target.expression.kind === ts.SyntaxKind.ImportKeyword
    )
      [target] = target.arguments;
    if (!target || !ts.isStringLiteralLike(target)) return;
    count++;
    const spec = target.text;
    const at = (n) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
    const local = resolveLocal(spec, file);
    if (local === null || (local === undefined && !packageExists(spec))) {
      findings.push({
        file,
        line: at(node),
        message: `vi.mock("${spec}"): no such module`,
      });
      return;
    }
    if (!local || !factory || !ts.isFunctionLike(factory)) return;
    const names = exportsOf(local);
    if (!names) return;
    for (const value of returned(factory))
      for (const property of propertiesOf(value))
        if (!names.has(property.name) && property.name !== "__esModule")
          findings.push({
            file,
            line: at(property.node),
            message: `vi.mock("${spec}"): it exports no "${property.name}"`,
          });
  });
  return count;
}

/* ---------- run ---------- */

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")
      ? [path]
      : [];
  });
}

function run() {
  const schema = readRoutes(readFileSync(SCHEMA, "utf8"));
  const repo = process.env.INVENTARI_REPO_ROOT ?? resolve(ROOT, "..");
  const routes = [...schema, ...readExampleRoutes(repo)].map(compileRoute);
  const findings = [];
  let handlers = 0;
  let mocks = 0;
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, "utf8");
    const msw = /["']msw["']/.test(text);
    const vi = text.includes("vi.mock") || text.includes("vi.doMock");
    if (!msw && !vi) continue;
    const sf = parse(file);
    if (msw) handlers += checkHandlers(file, sf, routes, findings);
    if (vi) mocks += checkMocks(file, sf, findings);
  }
  return { routes: schema.length, handlers, mocks, findings };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { routes, handlers, mocks, findings } = run();
  if (!routes || !handlers) {
    console.error(
      `check-test-mocks: nothing to compare (${routes} routes, ${handlers} handlers)`,
    );
    process.exit(2);
  }
  for (const f of findings)
    console.error(`${relative(ROOT, f.file)}:${f.line}  ${f.message}`);
  if (findings.length) {
    console.error(
      `\n${findings.length} mock(s) stand in for something that does not exist.`,
    );
    process.exit(1);
  }
  console.log(
    `OK: ${handlers} handlers and ${mocks} vi.mock calls name things that exist.`,
  );
}
