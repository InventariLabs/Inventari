#!/usr/bin/env node
/**
 * check-api-response-types.mjs
 *
 * The response type of an API call is written by hand (`api.get<Partner>`), so
 * `tsc` accepts one the route does not answer with. This compares it with what
 * `src/types/api-generated.ts` says for the route and method of that call.
 *
 * A declared type differs when it promises something the schema does not: a
 * field the answer has not got, a field it may leave out or answer null, or a
 * narrower value. Declaring fewer fields than the answer carries is allowed.
 *
 * A call with no type argument is a finding too, unless its result is thrown
 * away or the route answers with no body.
 *
 * Modes:
 *   node check-api-response-types.mjs                    # report and exit 1
 *   node check-api-response-types.mjs --baseline         # only NEW findings fail
 *   node check-api-response-types.mjs --write-baseline   # drop fixed entries
 *   node check-api-response-types.mjs --quiet            # exit code only
 *
 * Baseline: frontend/scripts/api-response-types-baseline.json (count per file,
 * method, URL and declared type). It only shrinks: `--write-baseline` admits
 * no entry the file does not already hold.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const BASELINE = "scripts/api-response-types-baseline.json";
const SCHEMA = "src/types/api-generated.ts";

/** The clients that send a request, and what each puts before the path. */
const CLIENTS = {
  api: "/api/v1",
  writeOnce: "/api/v1",
  publicApi: "",
  axios: "",
};
const METHODS = new Set(["get", "post", "put", "patch", "delete"]);
const HOLE = "{}";

function isScanned(rel) {
  if (!/\.tsx?$/.test(rel)) return false;
  if (/\.test\.tsx?$/.test(rel)) return false;
  if (/(^|\/)(test|__tests__|types)\//.test(rel)) return false;
  return true;
}

function programOf(root) {
  const config = ts.getParsedCommandLineOfConfigFile(
    resolve(root, "tsconfig.json"),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  const rootNames = config.fileNames.filter((file) =>
    isScanned(relative(resolve(root, "src"), file)),
  );
  return ts.createProgram({
    rootNames: [...rootNames, resolve(root, SCHEMA)],
    options: { ...config.options, types: [] },
  });
}

/** `paths` of the generated schema: route → method → the JSON it answers. */
function routesOf(checker, schema) {
  const paths = checker
    .getExportsOfModule(checker.getSymbolAtLocation(schema))
    .find((symbol) => symbol.name === "paths");
  const member = (type, name) => {
    const symbol = type && checker.getPropertyOfType(type, name);
    return (
      symbol && checker.getNonNullableType(checker.getTypeOfSymbol(symbol))
    );
  };
  const routes = new Map();
  for (const route of checker.getDeclaredTypeOfSymbol(paths).getProperties()) {
    const methods = checker.getTypeOfSymbol(route);
    const answers = {};
    for (const method of METHODS) {
      const responses = member(member(methods, method), "responses");
      if (!responses) continue;
      const json = [];
      let empty = false;
      for (const code of responses.getProperties()) {
        if (!code.name.startsWith("2")) continue;
        const response = checker.getTypeOfSymbol(code);
        const body = member(member(response, "content"), "application/json");
        if (body) json.push(body);
        else empty = true;
      }
      answers[method] = { json, empty };
    }
    routes.set(route.name, answers);
  }
  return routes;
}

/** The request path a URL expression spells, `{}` where a value is filled in. */
function urlOf(checker, node) {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans.reduce(
      (url, span) =>
        url + (urlOf(checker, span.expression) ?? HOLE) + span.literal.text,
      node.head.text,
    );
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = urlOf(checker, node.left);
    return left === null ? null : left + (urlOf(checker, node.right) ?? HOLE);
  }
  const type = checker.getTypeAtLocation(node);
  return type.isStringLiteral() ? type.value : null;
}

/**
 * The routes a path may reach. A literal segment matches itself before a
 * parameter; a filled-in one matches a parameter before any literal.
 */
export function matchRoutes(routes, url, method) {
  let path = url.split("?")[0];
  // A hole glued to a segment is a query string built elsewhere.
  path = path.replace(/([^/])\{\}$/, "$1");
  const wanted = path.split("/");
  let candidates = [...routes.keys()].filter((route) => {
    if (!routes.get(route)[method]) return false;
    const parts = route.split("/");
    return (
      parts.length === wanted.length &&
      parts.every(
        (part, i) =>
          part === wanted[i] || part.startsWith("{") || wanted[i] === HOLE,
      )
    );
  });
  // Filling a value into a literal segment while another literal stands for a
  // parameter would reach a route nobody wrote.
  candidates = candidates.filter((route) => {
    const parts = route.split("/");
    const swapped = (test) =>
      wanted.some((segment, i) => test(segment, parts[i]));
    return !(
      swapped((segment, part) => segment === HOLE && !part.startsWith("{")) &&
      swapped((segment, part) => segment !== HOLE && part !== segment)
    );
  });
  wanted.forEach((segment, i) => {
    const preferred = candidates.filter((route) => {
      const part = route.split("/")[i];
      return segment === HOLE ? part.startsWith("{") : part === segment;
    });
    if (preferred.length > 0) candidates = preferred;
  });
  return candidates;
}

const membersOf = (type) => (type.isUnion() ? type.types : [type]);
const has = (type, flags) => (type.flags & flags) !== 0;
const OPEN = ts.TypeFlags.Any | ts.TypeFlags.Unknown;

/** What `declared` promises that a value of `schema` does not keep. */
function comparer(checker) {
  const assumed = new Set();

  function compare(declared, schema, at) {
    if (declared === schema || has(declared, OPEN)) return [];
    if (has(declared, ts.TypeFlags.Void)) return [];
    const wanted = membersOf(declared).filter(
      (t) => !has(t, ts.TypeFlags.Undefined),
    );
    const given = membersOf(schema).filter(
      (t) => !has(t, ts.TypeFlags.Undefined),
    );
    const problems = [];
    for (const value of given) {
      if (has(value, ts.TypeFlags.Null)) {
        if (!wanted.some((t) => has(t, ts.TypeFlags.Null))) {
          problems.push(`${at}: may be null`);
        }
        continue;
      }
      if (!has(value, ts.TypeFlags.Object | ts.TypeFlags.Intersection)) {
        // Whole, so that a union of literals is one promise.
        if (!has(value, OPEN) && checker.isTypeAssignableTo(value, declared)) {
          continue;
        }
        problems.push(...mismatch(declared, value, at));
        continue;
      }
      let best;
      for (const member of wanted) {
        if (has(member, ts.TypeFlags.Null) && wanted.length > 1) continue;
        const found = compareOne(member, value, at);
        if (!best || found.length < best.length) best = found;
        if (found.length === 0) break;
      }
      problems.push(...(best ?? mismatch(declared, value, at)));
    }
    return [...new Set(problems)];
  }

  const text = (type) =>
    checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation);

  function mismatch(declared, schema, at) {
    const [want, give] = [declared, schema].map((t) => text(t).slice(0, 60));
    return [`${at}: declared ${want}, the schema says ${give}`];
  }

  function compareOne(declared, schema, at) {
    if (declared === schema) return [];
    if (has(schema, OPEN)) return mismatch(declared, schema, at);
    const pair = `${declared.id}:${schema.id}`;
    if (assumed.has(pair)) return [];

    if (!has(declared, ts.TypeFlags.Object | ts.TypeFlags.Intersection)) {
      return checker.isTypeAssignableTo(schema, declared)
        ? []
        : mismatch(declared, schema, at);
    }

    assumed.add(pair);
    const problems = compareObjects(declared, schema, at);
    if (problems.length > 0) assumed.delete(pair);
    return problems;
  }

  function compareObjects(declared, schema, at) {
    const isList = (t) => checker.isArrayType(t) || checker.isTupleType(t);
    if (isList(declared) || isList(schema)) {
      if (!isList(declared) || !isList(schema)) {
        // `{}` and `object` promise nothing about a list.
        return !isList(declared) && declared.getProperties().length === 0
          ? []
          : mismatch(declared, schema, at);
      }
      if (checker.isTupleType(declared) && !checker.isTupleType(schema)) {
        return mismatch(declared, schema, at);
      }
      const elements = checker.getTypeArguments(declared);
      return checker.getTypeArguments(schema).flatMap((element, i) => {
        const want = checker.isTupleType(declared) ? elements[i] : elements[0];
        return want ? compare(want, element, `${at}[]`) : [];
      });
    }

    const index = checker.getIndexTypeOfType(schema, ts.IndexKind.String);
    const problems = [];
    for (const property of declared.getProperties()) {
      const name = `${at}.${property.name}`;
      const optional = has(property, ts.SymbolFlags.Optional);
      const answered = checker.getPropertyOfType(schema, property.name);
      if (!answered && !(index && optional)) {
        problems.push(`${name}: not in the answer`);
        continue;
      }
      if (answered && has(answered, ts.SymbolFlags.Optional) && !optional) {
        problems.push(`${name}: may be absent`);
      }
      problems.push(
        ...compare(
          checker.getTypeOfSymbol(property),
          answered ? checker.getTypeOfSymbol(answered) : index,
          name,
        ),
      );
    }

    const values = checker.getIndexTypeOfType(declared, ts.IndexKind.String);
    if (values) {
      const answered = schema
        .getProperties()
        .map((property) => checker.getTypeOfSymbol(property));
      for (const value of index ? [...answered, index] : answered) {
        problems.push(...compare(values, value, `${at}[key]`));
      }
    }
    return problems;
  }

  return compare;
}

const BINARY = /^(Blob|ArrayBuffer|string)$/;

/** Whether nothing reads what the call answers. */
function isDiscarded(call) {
  let node = call;
  while (
    ts.isAwaitExpression(node.parent) ||
    ts.isParenthesizedExpression(node.parent) ||
    ts.isVoidExpression(node.parent)
  ) {
    node = node.parent;
  }
  return ts.isExpressionStatement(node.parent);
}

function responseTypeOf(checker, call, method) {
  const config = call.arguments[["get", "delete"].includes(method) ? 1 : 2];
  if (!config) return null;
  const property = checker.getPropertyOfType(
    checker.getTypeAtLocation(config),
    "responseType",
  );
  const type = property && checker.getTypeOfSymbol(property);
  return type?.isStringLiteral() ? type.value : null;
}

/** The request a call sends, or null when it is not one. */
function requestOf(call) {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) {
    return callee.text === "getEveryPage"
      ? { method: "get", base: CLIENTS.api, everyPage: true }
      : null;
  }
  if (
    !ts.isPropertyAccessExpression(callee) ||
    !ts.isIdentifier(callee.expression) ||
    !Object.hasOwn(CLIENTS, callee.expression.text) ||
    !METHODS.has(callee.name.text)
  ) {
    return null;
  }
  return { method: callee.name.text, base: CLIENTS[callee.expression.text] };
}

function namesTypeParameter(checker, node) {
  if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
    const symbol = checker.getSymbolAtLocation(node.typeName);
    if (symbol && has(symbol, ts.SymbolFlags.TypeParameter)) return true;
  }
  return (
    (ts.forEachChild(node, (child) => namesTypeParameter(checker, child)) ??
      false) ||
    false
  );
}

/** Every request in `source` whose declared response type does not hold. */
function findingsIn(checker, routes, source, file) {
  const findings = [];

  const check = (call, { method, base, everyPage }) => {
    const [target] = call.arguments;
    const written = target && urlOf(checker, target);
    const [argument] = call.typeArguments ?? [];
    const declared = argument && checker.getTypeFromTypeNode(argument);
    // A generic passed through is judged where it is filled in.
    if (argument && namesTypeParameter(checker, argument)) return;

    const report = (problems) =>
      findings.push({
        file,
        line:
          source.getLineAndCharacterOfPosition(call.getStart(source)).line + 1,
        key: `${file} :: ${method.toUpperCase()} ${
          written?.split("?")[0] ?? target?.getText(source)
        } :: ${argument ? argument.getText(source).replace(/\s+/g, " ") : "untyped"}`,
        problems,
      });

    const binary = responseTypeOf(checker, call, method);
    if (binary && binary !== "json") {
      if (!argument) {
        if (!isDiscarded(call)) report(["no type argument"]);
      } else if (!BINARY.test(argument.getText(source))) {
        report([`a ${binary} answer is not ${argument.getText(source)}`]);
      }
      return;
    }

    const matched = written
      ? matchRoutes(routes, `${base}${written}`, method)
      : [];
    if (matched.length === 0) {
      report(["no route of the schema matches"]);
      return;
    }
    const answers = matched.map((route) => routes.get(route)[method]);
    if (!argument) {
      const bodiless = answers.every((answer) => answer.json.length === 0);
      if (!bodiless && !isDiscarded(call)) report(["no type argument"]);
      return;
    }

    const compare = comparer(checker);
    const problems = answers.flatMap(({ json }) => {
      if (json.length === 0) {
        return has(declared, ts.TypeFlags.Void)
          ? []
          : ["the route answers no JSON"];
      }
      return json.flatMap((body) => {
        if (!everyPage) return compare(declared, body, "answer");
        const items = checker.getPropertyOfType(body, "items");
        const [element] = items
          ? checker.getTypeArguments(checker.getTypeOfSymbol(items))
          : [];
        return element
          ? compare(declared, element, "item")
          : ["the route is not a paged list"];
      });
    });
    if (problems.length > 0) report([...new Set(problems)]);
  };

  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const request = requestOf(node);
      if (request) check(node, request);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

export function findingsOf(root) {
  const program = programOf(root);
  const checker = program.getTypeChecker();
  const routes = routesOf(
    checker,
    program.getSourceFile(resolve(root, SCHEMA)),
  );
  const src = resolve(root, "src");
  return program.getSourceFiles().flatMap((source) => {
    const file = relative(src, source.fileName).split("\\").join("/");
    return file.startsWith("..") || !isScanned(file)
      ? []
      : findingsIn(checker, routes, source, file);
  });
}

function tally(findings) {
  const counts = new Map();
  for (const { key } of findings) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
}

/** The entries of `current` the baseline covers, and what is over it. */
function againstBaseline(findings, baseline) {
  const current = tally(findings);
  const added = [...current].filter(([key, n]) => n > (baseline[key] ?? 0));
  const fixed = Object.entries(baseline).filter(
    ([key, n]) => (current.get(key) ?? 0) < n,
  );
  const kept = [...current]
    .map(([key, n]) => [key, Math.min(n, baseline[key] ?? 0)])
    .filter(([, n]) => n > 0)
    .sort();
  return {
    added: added.map(([key]) => key),
    fixed: fixed.map(([key]) => key),
    kept: Object.fromEntries(kept),
  };
}

function main() {
  const args = process.argv.slice(2);
  const quiet = args.includes("--quiet");
  const path = resolve(ROOT, BASELINE);
  const findings = findingsOf(ROOT);
  const baseline = existsSync(path)
    ? JSON.parse(readFileSync(path, "utf8")).calls
    : null;

  if (args.includes("--write-baseline")) {
    const calls = baseline
      ? againstBaseline(findings, baseline).kept
      : Object.fromEntries([...tally(findings)].sort());
    writeFileSync(path, JSON.stringify({ calls }, null, 2) + "\n");
    console.log(
      `api-response-types baseline written: ${Object.keys(calls).length} entr(y/ies) → ${BASELINE}`,
    );
    return;
  }

  const { added, fixed, kept } = againstBaseline(
    findings,
    args.includes("--baseline") ? (baseline ?? {}) : {},
  );
  if (added.length > 0) {
    console.error(
      `\napi-response-types: ${added.length} call(s) whose response type is not the route's\n`,
    );
    for (const key of added) {
      for (const f of findings.filter((each) => each.key === key)) {
        console.error(`  src/${f.file}:${f.line}  ${key.split(" :: ")[1]}`);
        for (const problem of f.problems.slice(0, 8)) {
          console.error(`      ${problem}`);
        }
      }
    }
    console.error(
      '\nDeclare the schema\'s type: components["schemas"]["…"], or what ' +
        "`paths` holds for the route. Where the schema says nothing, give " +
        "the route a response model.",
    );
    process.exit(1);
  }

  if (!quiet) {
    const listed = Object.values(kept).reduce((a, b) => a + b, 0);
    console.log(
      `api-response-types: every declared type holds (${listed} call(s) in the baseline).`,
    );
    if (fixed.length > 0) {
      console.log(
        `✓ ${fixed.length} baseline entr(y/ies) fixed — run --write-baseline to drop them.`,
      );
    }
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
