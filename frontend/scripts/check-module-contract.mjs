#!/usr/bin/env node
/**
 * check-module-contract.mjs
 *
 * The frontend module interface (`FrontendModule`, slot props in `SlotDataMap`,
 * the slot table in docs/FRONTEND_MODULE_GUIDE.md) is a contract that modules
 * outside this repository build against.
 *
 *   - removed or renamed slot / field                       -> error
 *   - a field's type changed                                -> error
 *   - optional field becoming required                      -> error
 *   - a new *required* field, at any depth                  -> error
 *
 * Additions pass: new slots, fields, optional fields or parameters, union
 * members, and required -> optional. A removed union member is a break even when
 * another replaces it (`undefined` for `null`).
 *
 * The snapshot records shapes, not annotations: named types are expanded through
 * the TypeScript checker, except types declared outside this checkout (name and
 * type arguments) and wire schemas from `src/types/api-generated.ts` (schema
 * name, as `make check-api-types` freezes those).
 *
 * The guide table lists every slot and no other, each row every prop, marked
 * `name?` exactly when optional, with a status matching whether an in-tree module
 * contributes. Its other columns are hand-written.
 *
 * Modes:
 *   node check-module-contract.mjs                  verify snapshot + guide
 *   node check-module-contract.mjs --write-snapshot refresh the snapshot
 *   node check-module-contract.mjs --guide          check the guide only
 *
 * Run from the host when changing a slot: the frontend container mounts only
 * `frontend/`, so the guide check is skipped there.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import ts from "typescript";

// `import.meta.dirname`: under vitest, vite rewrites `new URL("..",
// import.meta.url)` as an asset URL.
const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const INTERFACES_PATH = resolve(
  ROOT,
  "src/lib/moduleRegistry/moduleInterfaces.ts",
);
const SLOTS_PATH = resolve(ROOT, "src/lib/moduleRegistry/slotProps.ts");
const SNAPSHOT_PATH = resolve(ROOT, "scripts/module-contract.json");
const GUIDE_PATH = resolve(ROOT, "../docs/FRONTEND_MODULE_GUIDE.md");
const MODULES_PATH = resolve(ROOT, "src/modules");
const GENERATED_TYPES_PATH = resolve(ROOT, "src/types/api-generated.ts");
// The snapshot format changed from annotation text to resolved shapes, so a
// version-1 file cannot be compared against this one.
const SNAPSHOT_VERSION = 2;

const FIELD_HEADING = "## `FrontendModule` Interface Reference";
const GUIDE_HEADING = "### Complete Slot Reference";
const GUIDE_NEXT_HEADING = "\n> **Status semantics";

/**
 * `paths` and `moduleResolution` come from `tsconfig.json`, so `@/types`
 * resolves as in the build.
 */
function compilerOptions() {
  const config = ts.readConfigFile(
    resolve(ROOT, "tsconfig.json"),
    ts.sys.readFile,
  );
  if (config.error)
    throw new Error(
      `cannot read tsconfig.json: ${ts.flattenDiagnosticMessageText(
        config.error.messageText,
        " ",
      )}`,
    );
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, ROOT);
  return { ...parsed.options, noEmit: true };
}

/**
 * Parsed files of installed packages, the standard library above all. Every
 * program is built with the same options and packages do not change under a
 * running process, so each is parsed once.
 */
const packageSources = new Map();

/**
 * A program over `sources` (`{ absolutePath: text }`); other imports resolve
 * from disk. Tests pass fixtures, the live path the two contract files.
 */
function programFor(sources, options = compilerOptions()) {
  const host = ts.createCompilerHost(options, /* setParentNodes */ true);
  const readSourceFile = host.getSourceFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const directoryExists = host.directoryExists?.bind(host);
  const readFile = host.readFile.bind(host);
  const directories = new Set(
    Object.keys(sources).map((fileName) => resolve(fileName, "..")),
  );

  host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) => {
    if (!Object.hasOwn(sources, fileName)) {
      const cached = packageSources.get(fileName);
      if (cached) return cached;
      const parsed = readSourceFile(
        fileName,
        languageVersion,
        onError,
        shouldCreate,
      );
      if (parsed && !isOwnSource(fileName))
        packageSources.set(fileName, parsed);
      return parsed;
    }
    return ts.createSourceFile(
      fileName,
      sources[fileName],
      languageVersion,
      /* setParentNodes */ true,
    );
  };
  host.fileExists = (fileName) =>
    Object.hasOwn(sources, fileName) || fileExists(fileName);
  // Relative imports between in-memory files resolve only when their directory
  // is visible to the resolver as well.
  host.directoryExists = (directory) =>
    directories.has(directory) || Boolean(directoryExists?.(directory));
  host.readFile = (fileName) =>
    Object.hasOwn(sources, fileName) ? sources[fileName] : readFile(fileName);

  return ts.createProgram({
    rootNames: Object.keys(sources),
    options,
    host,
  });
}

/** The interface declaration named `name`, or an error naming the file. */
function findInterface(source, name, file) {
  let found;
  source.forEachChild((node) => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === name)
      found = node;
  });
  if (!found)
    throw new Error(
      `${relative(ROOT, file)} no longer declares \`interface ${name}\` — ` +
        "the contract gate cannot read it",
    );
  return found;
}

/**
 * Whether a declaration belongs to this checkout; `node_modules` types are
 * recorded by name.
 */
function isOwnSource(file) {
  return Boolean(file) && !file.includes("/node_modules/");
}

/** The wire schema a generated type names, or `undefined` for a hand-written one. */
function generatedSchemaOf(context, type) {
  const symbols = [type.aliasSymbol, type.getSymbol()].filter(Boolean);
  const generated = symbols.some((symbol) =>
    (symbol.declarations ?? []).some(
      (declaration) =>
        declaration.getSourceFile().fileName === GENERATED_TYPES_PATH,
    ),
  );
  if (!generated) return undefined;

  return schemaNames(context).get(type) ?? "?";
}

const schemaNameCache = new WeakMap();

/** `Type -> schema name` for everything under `components["schemas"]`. */
function schemaNames(context) {
  const cached = schemaNameCache.get(context.program);
  if (cached) return cached;
  const names = new Map();
  schemaNameCache.set(context.program, names);

  const source = context.program.getSourceFile(GENERATED_TYPES_PATH);
  if (!source) return names;
  let components;
  source.forEachChild((node) => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === "components")
      components = node;
  });
  const schemas = components?.members.find(
    (member) => member.name?.getText() === "schemas",
  );
  if (!schemas?.type) return names;
  const { checker } = context;
  for (const property of checker.getPropertiesOfType(
    checker.getTypeFromTypeNode(schemas.type),
  )) {
    const declaration = property.valueDeclaration ?? property.declarations?.[0];
    if (!declaration) continue;
    names.set(
      checker.getTypeOfSymbolAtLocation(property, declaration),
      property.getName(),
    );
  }
  return names;
}

/** A named type's name, unless the checker made one up for an object literal. */
function typeName(type) {
  const symbol = type.aliasSymbol ?? type.getSymbol();
  const name = symbol?.getName();
  if (!name || name.startsWith("__")) return undefined;
  return name;
}

function declarationFile(type) {
  const symbol = type.aliasSymbol ?? type.getSymbol();
  return symbol?.declarations?.[0]?.getSourceFile()?.fileName;
}

/** Sort object keys so the snapshot's diff carries only real changes. */
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const sorted = {};
    for (const key of Object.keys(value).sort())
      sorted[key] = sortKeys(value[key]);
    return sorted;
  }
  return value;
}

/** A descriptor's canonical text, for equality regardless of key order. */
function canonical(descriptor) {
  return JSON.stringify(sortKeys(descriptor));
}

/**
 * A type as a JSON descriptor: a primitive keyword string, or `{ obj }`,
 * `{ index }`, `{ array }`, `{ tuple }`, `{ union }`, `{ intersect }`, `{ fn }`,
 * `{ ext }` (outside this checkout), `{ schema }` (wire schema), `{ literal }`,
 * `{ ref }` (cycle) or `{ param }`.
 */
function describeType({ program, checker }, type, stack = []) {
  const context = { program, checker };
  if (stack.includes(type)) return { ref: typeName(type) ?? "<recursive>" };
  const next = [...stack, type];
  const flags = type.flags;

  if (flags & ts.TypeFlags.String) return "string";
  if (flags & ts.TypeFlags.Number) return "number";
  if (flags & ts.TypeFlags.Boolean) return "boolean";
  if (flags & ts.TypeFlags.Any) return "any";
  if (flags & ts.TypeFlags.Unknown) return "unknown";
  if (flags & ts.TypeFlags.Never) return "never";
  if (flags & ts.TypeFlags.Void) return "void";
  if (flags & ts.TypeFlags.Null) return "null";
  if (flags & ts.TypeFlags.Undefined) return "undefined";
  if (flags & ts.TypeFlags.StringLiteral) return { literal: type.value };
  if (flags & ts.TypeFlags.NumberLiteral) return { literal: type.value };

  // `Array<T>` and `T[]` are the same contract written two ways, so both are
  // recorded as an array of the element before any name is looked at.
  if (checker.isArrayType(type))
    return {
      array: describeType(context, checker.getTypeArguments(type)[0], next),
    };
  if (checker.isTupleType(type))
    return {
      tuple: checker
        .getTypeArguments(type)
        .map((member) => describeType(context, member, next)),
    };

  const name = typeName(type);
  if (name && !isOwnSource(declarationFile(type))) {
    // Only the contract's own type arguments: an alias such as `LucideIcon`
    // carries the package's React plumbing, which would churn on an upgrade.
    const symbol = type.aliasSymbol ?? type.getSymbol();
    const declaration = symbol?.declarations?.[0];
    const generic =
      !declaration || (declaration.typeParameters?.length ?? 0) > 0;
    const args = generic
      ? (type.aliasTypeArguments ?? type.typeArguments ?? [])
      : [];
    return args.length === 0
      ? { ext: name }
      : {
          ext: name,
          args: args.map((arg) => describeType(context, arg, next)),
        };
  }

  const schema = generatedSchemaOf(context, type);
  if (schema) return { schema };

  if (type.isTypeParameter())
    return { param: type.getSymbol()?.getName() ?? "?" };

  if (flags & ts.TypeFlags.Union) {
    const members = [];
    let sawTrue = false;
    let sawFalse = false;
    for (const member of type.types) {
      if (member.flags & ts.TypeFlags.BooleanLiteral) {
        if (member.intrinsicName === "true") sawTrue = true;
        else sawFalse = true;
        continue;
      }
      members.push(describeType(context, member, next));
    }
    // A checker splits `boolean` into `true | false`; the contract reads one
    // keyword, so the pair is put back together.
    if (sawTrue && sawFalse) members.push("boolean");
    members.sort((a, b) => canonical(a).localeCompare(canonical(b)));
    return members.length === 1 ? members[0] : { union: members };
  }

  if (flags & ts.TypeFlags.Intersection)
    return {
      intersect: type.types.map((member) =>
        describeType(context, member, next),
      ),
    };

  const signature = type.getCallSignatures()[0];
  if (signature) {
    const fn = {};
    fn.params = signature.getParameters().map((parameter) => {
      const declaration =
        parameter.valueDeclaration ?? parameter.declarations?.[0];
      const optional =
        Boolean(parameter.flags & ts.SymbolFlags.Optional) ||
        (ts.isParameter(declaration) &&
          Boolean(declaration.questionToken || declaration.initializer));
      const parameterType = declaration
        ? checker.getTypeOfSymbolAtLocation(parameter, declaration)
        : undefined;
      return {
        name: parameter.getName(),
        optional,
        type: parameterType
          ? describeType(context, parameterType, next)
          : "unknown",
      };
    });
    fn.returns = describeType(context, signature.getReturnType(), next);
    return { fn };
  }

  const props = {};
  for (const property of type.getProperties()) {
    const declaration =
      property.valueDeclaration ??
      property.declarations?.[0] ??
      type.aliasSymbol?.declarations?.[0] ??
      type.getSymbol()?.declarations?.[0];
    const propertyType = declaration
      ? checker.getTypeOfSymbolAtLocation(property, declaration)
      : undefined;
    props[property.getName()] = {
      optional: Boolean(property.flags & ts.SymbolFlags.Optional),
      type: propertyType
        ? describeType(context, propertyType, next)
        : "unknown",
    };
  }
  const indexes = checker.getIndexInfosOfType(type).map((info) => ({
    key: describeType(context, info.keyType, next),
    value: describeType(context, info.type, next),
  }));

  if (Object.keys(props).length > 0 || indexes.length === 0)
    return { obj: props };
  return { index: indexes };
}

function memberContract(context, declaration, where) {
  const props = {};
  for (const member of declaration.members) {
    if (!ts.isPropertySignature(member) || !ts.isIdentifier(member.name))
      throw new Error(
        `${where} carries a member this gate cannot read (${member.getText()}); ` +
          "the module contract must stay a plain object type",
      );
    props[member.name.text] = {
      optional: Boolean(member.questionToken),
      type: describeType(
        context,
        context.checker.getTypeFromTypeNode(member.type),
      ),
    };
  }
  return { props };
}

/** `FrontendModule` or `SlotContribution` as `{ props: { name: shape } }`. */
function interfaceContract(context, name, file) {
  const source = context.program.getSourceFile(file);
  if (!source) throw new Error(`cannot read ${relative(ROOT, file)}`);
  const declaration = findInterface(source, name, file);
  return memberContract(context, declaration, `interface ${name}`);
}

/** `SlotDataMap` as `{ props: { slot: <slot data shape> } }`. */
function slotMapContract(context, file) {
  const source = context.program.getSourceFile(file);
  if (!source) throw new Error(`cannot read ${relative(ROOT, file)}`);
  const declaration = findInterface(source, "SlotDataMap", file);
  const slots = {};
  for (const member of declaration.members) {
    if (!ts.isPropertySignature(member) || !ts.isIdentifier(member.name))
      throw new Error(
        `SlotDataMap carries a member this gate cannot read ` +
          `(${member.getText()}); every slot must be a named property`,
      );
    if (!member.type)
      throw new Error(`slot \`${member.name.text}\` declares no type`);
    slots[member.name.text] = describeType(
      context,
      context.checker.getTypeFromTypeNode(member.type),
    );
  }
  return { props: slots };
}

function contractOf(program, interfacesPath, slotsPath) {
  const context = { program, checker: program.getTypeChecker() };
  return {
    version: SNAPSHOT_VERSION,
    frontendModule: interfaceContract(
      context,
      "FrontendModule",
      interfacesPath,
    ),
    slotContribution: interfaceContract(
      context,
      "SlotContribution",
      interfacesPath,
    ),
    slotDataMap: slotMapContract(context, slotsPath),
  };
}

/** The contract of in-memory sources, for tests. */
export function contractFromSources(sources, interfacesPath, slotsPath) {
  return contractOf(programFor(sources), interfacesPath, slotsPath);
}

/** The live contract, read from the two source files beside this script. */
export function readContract() {
  return contractOf(
    programFor({
      [INTERFACES_PATH]: readFileSync(INTERFACES_PATH, "utf8"),
      [SLOTS_PATH]: readFileSync(SLOTS_PATH, "utf8"),
    }),
    INTERFACES_PATH,
    SLOTS_PATH,
  );
}

/** A descriptor's kind, which decides how two of them are compared. */
function kindOf(descriptor) {
  if (typeof descriptor === "string") return "primitive";
  if (descriptor.obj) return "object";
  if (descriptor.index) return "index";
  if (descriptor.array) return "array";
  if (descriptor.tuple) return "tuple";
  if (descriptor.union) return "union";
  if (descriptor.intersect) return "intersect";
  if (descriptor.fn) return "function";
  if (descriptor.ext) return "external";
  if (descriptor.literal !== undefined) return "literal";
  if (descriptor.schema) return "schema";
  if (descriptor.ref) return "ref";
  if (descriptor.param) return "param";
  return "unknown";
}

/** A descriptor as a short phrase, for a one-line finding. */
function print(descriptor) {
  if (typeof descriptor === "string") return descriptor;
  switch (kindOf(descriptor)) {
    case "object":
      return "{ … }";
    case "index":
      return descriptor.index
        .map((entry) => `[key: ${print(entry.key)}]: ${print(entry.value)}`)
        .join("; ");
    case "array":
      return `${print(descriptor.array)}[]`;
    case "tuple":
      return `[${descriptor.tuple.map(print).join(", ")}]`;
    case "union":
      return descriptor.union.map(print).join(" | ");
    case "intersect":
      return descriptor.intersect.map(print).join(" & ");
    case "function":
      return `(…) => ${print(descriptor.fn.returns)}`;
    case "external":
      return `${descriptor.ext}${descriptor.args ? "<…>" : ""}`;
    case "literal":
      return JSON.stringify(descriptor.literal);
    case "schema":
      return descriptor.schema;
    case "ref":
      return descriptor.ref;
    case "param":
      return descriptor.param;
    default:
      return JSON.stringify(descriptor);
  }
}

function typeChanged(where, before, after, changes) {
  changes.push(`${where}: type ${print(before)} -> ${print(after)}`);
}

/** A descriptor without the `undefined` an optional member carries. */
function withoutUndefined(descriptor) {
  if (!descriptor || !descriptor.union) return descriptor;
  const rest = descriptor.union.filter((member) => member !== "undefined");
  if (rest.length === 1) return rest[0];
  return { union: rest };
}

function compareMembers(where, before, after, changes) {
  for (const [name, shape] of Object.entries(before ?? {})) {
    const now = after?.[name];
    if (!now) {
      changes.push(`${where}.${name}: removed (or renamed)`);
      continue;
    }
    if (shape.optional && !now.optional) {
      changes.push(`${where}.${name}: optional -> required`);
      // Making a member required drops the `| undefined` from its type; only
      // a change beyond that is a second finding.
      compareType(
        `${where}.${name}`,
        withoutUndefined(shape.type),
        now.type,
        changes,
      );
      continue;
    }
    compareType(`${where}.${name}`, shape.type, now.type, changes);
  }
  for (const [name, shape] of Object.entries(after ?? {})) {
    if (before?.[name]) continue;
    if (!shape.optional)
      changes.push(
        `${where}.${name}: new required field (only optional fields may be added)`,
      );
  }
}

function compareObjects(where, before, after, changes) {
  compareMembers(where, before.obj, after.obj, changes);
  const beforeIndex = before.index ?? [];
  const afterIndex = after.index ?? [];
  for (let i = 0; i < beforeIndex.length; i++) {
    const now = afterIndex[i];
    if (!now) {
      changes.push(
        `${where}: index signature ${print(beforeIndex[i])} removed`,
      );
      continue;
    }
    compareType(
      `${where}[key: ${print(now.key)}]`,
      beforeIndex[i].value,
      now.value,
      changes,
    );
    if (canonical(beforeIndex[i].key) !== canonical(now.key))
      typeChanged(`${where}: index key`, beforeIndex[i].key, now.key, changes);
  }
}

function compareFunction(where, before, after, changes) {
  const beforeParams = before.fn.params;
  const afterParams = after.fn.params;
  for (let i = 0; i < beforeParams.length; i++) {
    const was = beforeParams[i];
    const now = afterParams[i];
    if (!now) {
      changes.push(`${where}(${was.name}): parameter removed`);
      continue;
    }
    if (was.optional && !now.optional)
      changes.push(`${where}(${now.name}): optional -> required`);
    compareType(`${where}(${now.name})`, was.type, now.type, changes);
  }
  for (let i = beforeParams.length; i < afterParams.length; i++) {
    if (!afterParams[i].optional)
      changes.push(
        `${where}(${afterParams[i].name}): new required parameter ` +
          "(only optional parameters may be added)",
      );
  }
  compareType(
    `${where}(): return`,
    before.fn.returns,
    after.fn.returns,
    changes,
  );
}

/** A union's members; a type not written as a union is a union of one. */
function unionMembers(descriptor) {
  return kindOf(descriptor) === "union" ? descriptor.union : [descriptor];
}

const NULLABLE_MEMBERS = new Set(["undefined", "null"]);

/**
 * Two unions as sets of values: an added member is additive, a removed one is a
 * finding. With one payload member and the same nullables, payloads are compared
 * field by field so a nested change names its field.
 */
function compareUnion(where, before, after, changes) {
  const beforeNullable = before.filter((member) =>
    NULLABLE_MEMBERS.has(member),
  );
  const afterNullable = after.filter((member) => NULLABLE_MEMBERS.has(member));
  const beforePayload = before.filter(
    (member) => !NULLABLE_MEMBERS.has(member),
  );
  const afterPayload = after.filter((member) => !NULLABLE_MEMBERS.has(member));

  if (
    beforePayload.length === 1 &&
    afterPayload.length === 1 &&
    canonical(beforeNullable) === canonical(afterNullable)
  ) {
    compareType(where, beforePayload[0], afterPayload[0], changes);
    return;
  }

  const afterMembers = new Set(after.map(canonical));
  for (const member of before) {
    if (!afterMembers.has(canonical(member)))
      changes.push(`${where}: union member ${print(member)} removed`);
  }
}

/**
 * Record what a module built against `before` would break on. A non-union counts
 * as a union of one, so `string` -> `string | undefined` passes. `undefined` and
 * `null` are distinct members.
 */
function compareType(where, before, after, changes) {
  if (canonical(before) === canonical(after)) return;

  if (kindOf(before) === "union" || kindOf(after) === "union") {
    compareUnion(where, unionMembers(before), unionMembers(after), changes);
    return;
  }

  const kind = kindOf(before);
  if (kind !== kindOf(after)) {
    typeChanged(where, before, after, changes);
    return;
  }

  switch (kind) {
    case "object":
      compareObjects(where, before, after, changes);
      return;
    case "index":
      compareObjects(
        where,
        { obj: {}, index: before.index },
        { obj: {}, index: after.index },
        changes,
      );
      return;
    case "array":
      compareType(`${where}[]`, before.array, after.array, changes);
      return;
    case "tuple": {
      for (let i = 0; i < before.tuple.length; i++) {
        if (!after.tuple[i]) {
          changes.push(`${where}[${i}]: removed from the tuple`);
          continue;
        }
        compareType(`${where}[${i}]`, before.tuple[i], after.tuple[i], changes);
      }
      return;
    }
    case "intersect": {
      const afterMembers = new Set(after.intersect.map(canonical));
      for (const member of before.intersect) {
        if (!afterMembers.has(canonical(member)))
          changes.push(`${where}: intersect member ${print(member)} removed`);
      }
      return;
    }
    case "function":
      compareFunction(where, before, after, changes);
      return;
    case "external": {
      if (before.ext !== after.ext) {
        typeChanged(where, before, after, changes);
        return;
      }
      const beforeArgs = before.args ?? [];
      const afterArgs = after.args ?? [];
      for (let i = 0; i < Math.max(beforeArgs.length, afterArgs.length); i++) {
        if (!beforeArgs[i] || !afterArgs[i]) {
          changes.push(`${where}: type ${print(before)} -> ${print(after)}`);
          return;
        }
        compareType(`${where}<arg ${i}>`, beforeArgs[i], afterArgs[i], changes);
      }
      return;
    }
    default:
      typeChanged(where, before, after, changes);
  }
}

/** Breaking changes between two recorded contracts; additions are not changes. */
export function breakingChanges(previous, current) {
  const changes = [];

  compareMembers(
    "frontendModule",
    previous.frontendModule?.props,
    current.frontendModule?.props,
    changes,
  );
  compareMembers(
    "slotContribution",
    previous.slotContribution?.props,
    current.slotContribution?.props,
    changes,
  );

  const before = previous.slotDataMap?.props ?? {};
  const now = current.slotDataMap?.props ?? {};
  for (const [slot, shape] of Object.entries(before)) {
    if (!now[slot]) {
      changes.push(`slotDataMap.${slot}: slot removed (or renamed)`);
      continue;
    }
    compareType(`slotDataMap.${slot}`, shape, now[slot], changes);
  }

  return changes;
}

/** The props a slot passes, for the guide check: an object slot's fields. */
function slotProps(shape) {
  return shape?.obj ?? {};
}

/**
 * The guide's slot table as `[{ slot, props, optional, status }]`, `optional`
 * holding props written `name?`. The section ends at the status-semantics note;
 * a missing table is an error, not an empty answer.
 */
export function readGuideTable(markdown) {
  const start = markdown.indexOf(GUIDE_HEADING);
  if (start === -1)
    throw new Error(`no "${GUIDE_HEADING}" in the module guide`);
  const end = markdown.indexOf(GUIDE_NEXT_HEADING, start);
  const section = markdown.slice(start, end === -1 ? undefined : end);

  const rows = [];
  for (const line of section.split("\n")) {
    if (!line.trimStart().startsWith("|")) continue;
    const cells = line
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((cell) => cell.trim());
    if (cells.length < 4) continue;
    const slot = cells[0].match(/^`([a-z_]+)`$/);
    if (!slot) continue; // header and separator rows

    const props = [];
    const optional = [];
    for (const token of cells[2].matchAll(/`([^`]+)`/g)) {
      // A call's parameters (`onReject(request, notes?)`) are not props.
      const text = token[1].replace(/^\{|\}$/g, "").replace(/\(.*$/, "");
      for (const part of text.split(",")) {
        const written = part.trim();
        const name = written.replace(/\?$/, "");
        if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) continue;
        props.push(name);
        if (written.endsWith("?")) optional.push(name);
      }
    }
    rows.push({ slot: slot[1], props, optional, status: cells[3] });
  }
  return rows;
}

/**
 * The guide's `FrontendModule` field table as `[{ name, required }]`; a missing
 * table is an error, not an empty answer.
 */
export function readFieldTable(markdown) {
  const start = markdown.indexOf(FIELD_HEADING);
  if (start === -1)
    throw new Error(`no "${FIELD_HEADING}" in the module guide`);
  const end = markdown.indexOf("\n---", start);
  const section = markdown.slice(start, end === -1 ? undefined : end);

  const rows = [];
  for (const line of section.split("\n")) {
    if (!line.trimStart().startsWith("|")) continue;
    const cells = line
      .trim()
      .replace(/^\||\|$/g, "")
      .split(/(?<!\\)\|/)
      .map((cell) => cell.trim());
    const field = cells[0].match(/^`([A-Za-z_][A-Za-z0-9_]*)`$/);
    if (!field || cells.length < 4) continue; // header and separator rows
    rows.push({ name: field[1], required: cells[2] === "Yes" });
  }
  return rows;
}

/**
 * Where the field table and `FrontendModule` disagree: unknown, missing or
 * duplicate rows, or wrong requiredness.
 */
export function fieldFindings(fields, rows) {
  const findings = [];
  const seen = new Set();
  for (const row of rows) {
    if (seen.has(row.name)) findings.push(`GUIDE FIELD DUPLICATE  ${row.name}`);
    seen.add(row.name);
    const field = fields[row.name];
    if (!field) {
      findings.push(
        `GUIDE FIELD UNKNOWN  ${row.name} — not a FrontendModule field`,
      );
      continue;
    }
    if (row.required === Boolean(field.optional))
      findings.push(
        `GUIDE FIELD REQUIRED  ${row.name} — the row says ` +
          `${row.required ? "required" : "optional"}, the type says ` +
          `${field.optional ? "optional" : "required"}`,
      );
  }
  for (const name of Object.keys(fields)) {
    if (!seen.has(name)) findings.push(`GUIDE FIELD MISSING  ${name}`);
  }
  return findings;
}

/** Slot names an in-tree module registers into today. */
export function contributedSlots(dir = MODULES_PATH) {
  const contributed = new Set();
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = resolve(directory, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name))
        continue;
      const text = readFileSync(full, "utf8");
      for (const match of text.matchAll(/slot:\s*"([a-z_]+)"/g))
        contributed.add(match[1]);
    }
  };
  if (existsSync(dir)) walk(dir);
  return contributed;
}

/**
 * Where the guide and `SlotDataMap` disagree: slots, props, optional marks or
 * status.
 */
export function guideFindings(slots, rows, contributed) {
  const findings = [];
  const byName = new Map();

  for (const row of rows) {
    if (byName.has(row.slot)) findings.push(`GUIDE DUPLICATE  ${row.slot}`);
    byName.set(row.slot, row);
  }

  for (const [slot, row] of byName) {
    const shape = slots[slot];
    if (!shape) {
      findings.push(`GUIDE UNKNOWN SLOT  ${slot} — not in SlotDataMap`);
      continue;
    }
    const passed = slotProps(shape);
    for (const prop of row.props) {
      if (!Object.hasOwn(passed, prop))
        findings.push(
          `GUIDE UNKNOWN PROP  ${slot}.${prop} — the slot does not pass it`,
        );
    }
    for (const [prop, field] of Object.entries(passed)) {
      if (!row.props.includes(prop)) {
        findings.push(
          `GUIDE MISSING PROP  ${slot}.${prop} — the slot passes it, the row does not list it`,
        );
        continue;
      }
      const saysOptional = row.optional.includes(prop);
      if (saysOptional !== Boolean(field.optional))
        findings.push(
          `GUIDE OPTIONAL  ${slot}.${prop} — the row says ` +
            `${saysOptional ? "optional" : "required"}, the type says ` +
            `${field.optional ? "optional" : "required"}`,
        );
    }
    const active = contributed.has(slot);
    const saysActive = row.status.startsWith("Active");
    if (active !== saysActive)
      findings.push(
        `GUIDE STATUS  ${slot} — table says "${row.status}", ` +
          (active
            ? "an in-tree module contributes to it"
            : "no in-tree module contributes to it"),
      );
  }

  for (const slot of Object.keys(slots)) {
    if (!byName.has(slot)) findings.push(`GUIDE MISSING  ${slot}`);
  }

  return findings;
}

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

function main() {
  const args = process.argv.slice(2);
  const guideOnly = args.includes("--guide");

  if (!guideOnly) {
    const current = readContract();

    if (args.includes("--write-snapshot")) {
      writeFileSync(
        SNAPSHOT_PATH,
        `${JSON.stringify(sortKeys(current), null, 2)}\n`,
      );
      console.log(
        `✓ module contract snapshot refreshed: ` +
          `${Object.keys(current.slotDataMap.props).length} slot(s)`,
      );
      process.exit(0);
    }

    if (!existsSync(SNAPSHOT_PATH)) {
      console.error(
        `✗ no module contract snapshot at ${relative(ROOT, SNAPSHOT_PATH)} — ` +
          "run: npm run check:modules:contract:write",
      );
      process.exit(1);
    }

    const previous = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8"));
    if (previous.version !== SNAPSHOT_VERSION) {
      console.error(
        `✗ module contract snapshot version ${previous.version} — this gate ` +
          `reads version ${SNAPSHOT_VERSION}; regenerate it`,
      );
      process.exit(1);
    }

    const changes = breakingChanges(previous, current);
    if (changes.length > 0) {
      for (const change of changes) console.error(`MODULE-CONTRACT ${change}`);
      console.error(
        "\n✗ the module contract changed in a way an external module cannot " +
          "follow. A rename leaves the old name registered; a new optional " +
          "field, a new slot and an optional parameter are additive and pass. " +
          "If the break is intended, regenerate " +
          "(npm run check:modules:contract:write) and say why in the commit " +
          "message; after v0.11.0 it also gets a **Breaking** entry in " +
          "CHANGELOG.md (AGENTS.md, Changelog).",
      );
      process.exit(1);
    }

    console.log(
      `module-contract: ${plural(
        Object.keys(current.slotDataMap.props).length,
        "slot",
        "slots",
      )}, ` +
        `${plural(
          Object.keys(current.frontendModule.props).length,
          "FrontendModule field",
          "FrontendModule fields",
        )}, snapshot matches`,
    );
  }

  if (!existsSync(GUIDE_PATH)) {
    console.log(
      `module-contract: guide not mounted at ${relative(
        ROOT,
        GUIDE_PATH,
      )} — slot table not checked here`,
    );
    return;
  }

  const contract = readContract();
  const slots = contract.slotDataMap.props;
  const guide = readFileSync(GUIDE_PATH, "utf8");
  const findings = [
    ...guideFindings(slots, readGuideTable(guide), contributedSlots()),
    ...fieldFindings(contract.frontendModule.props, readFieldTable(guide)),
  ];

  if (findings.length > 0) {
    for (const finding of findings) console.error(`MODULE-CONTRACT ${finding}`);
    console.error(
      "\n✗ the guide disagrees with the module contract. A FrontendModule field " +
        "needs a row in the interface table, marked Yes only when the type " +
        "requires it. Add a row for a " +
        "new slot (the other columns are prose: where it renders and what it is " +
        "for), remove a slot that is gone, list every prop the slot passes " +
        "(`name?` for an optional one), and correct any status the tree no " +
        "longer supports.",
    );
    process.exit(1);
  }

  console.log(
    `module-contract: guide lists ${plural(
      Object.keys(slots).length,
      "slot",
      "slots",
    )} and ${plural(
      Object.keys(contract.frontendModule.props).length,
      "FrontendModule field",
      "FrontendModule fields",
    )}, tables match`,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)
) {
  main();
}
