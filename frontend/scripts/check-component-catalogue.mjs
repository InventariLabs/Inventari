#!/usr/bin/env node
/**
 * check-component-catalogue.mjs
 *
 * Every variant and size of `Button` and `Badge` is shown in the catalogue of
 * the shared controls (`frontend/catalogue/`): inside an `S`, the specimen that
 * names it. Buttons of a window or of another control's insides do not count.
 *
 * A specimen's attributes are read as written, so a variant passed as an
 * expression shows nothing here.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const COMPONENTS = ["Button", "Badge"];

/**
 * Second names of one look, which need no specimen of their own while their
 * classes stay the same as a shown one's.
 */
const ALIASES = new Set([
  "Button variant primary",
  "Button variant destructive",
  "Button size md",
]);

const parse = (source) =>
  ts.createSourceFile(
    "source.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

function visit(node, each) {
  each(node);
  ts.forEachChild(node, (child) => visit(child, each));
}

const keyOf = (property) => property.name.text ?? property.name.getText();

const property = (object, name) =>
  object?.properties.find((p) => p.name && keyOf(p) === name)?.initializer;

/** A literal as a plain value, so that compound entries can be compared. */
function literal(node) {
  if (!node) return undefined;
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(literal);
  return ts.isStringLiteralLike(node) ? node.text : node.getText();
}

/**
 * The axes of a `cva` call: for each, its default and a map from every name to
 * what it looks like (its classes and the compound classes it takes part in).
 */
export function variantsOf(source) {
  let config;
  visit(parse(source), (node) => {
    if (ts.isCallExpression(node) && node.expression.getText() === "cva")
      config = node.arguments[1];
  });
  const variants = config && property(config, "variants");
  if (!variants) throw new Error("No `cva(...)` with variants found");
  const compounds = (property(config, "compoundVariants")?.elements ?? []).map(
    (entry) =>
      Object.fromEntries(
        entry.properties.map((p) => [keyOf(p), literal(p.initializer)]),
      ),
  );
  const defaults = property(config, "defaultVariants");

  return Object.fromEntries(
    variants.properties.map((axis) => {
      const name = keyOf(axis);
      const looks = new Map(
        axis.initializer.properties.map((p) => {
          const value = keyOf(p);
          const joined = compounds
            .filter((entry) => [entry[name]].flat().includes(value))
            .map((entry) => JSON.stringify({ ...entry, [name]: undefined }));
          return [value, [literal(p.initializer), ...joined].join("\n")];
        }),
      );
      return [name, { fallback: literal(property(defaults, name)), looks }];
    }),
  );
}

/** The attributes of each `<component>` standing inside an `<S>`. */
export function specimensIn(source, component) {
  const found = [];
  const walk = (node, inside) => {
    const opening = ts.isJsxElement(node)
      ? node.openingElement
      : ts.isJsxSelfClosingElement(node)
        ? node
        : null;
    const tag = opening?.tagName.getText();
    if (inside && tag === component) {
      found.push(
        Object.fromEntries(
          opening.attributes.properties.filter(ts.isJsxAttribute).map((a) => {
            const value = a.initializer;
            return [
              a.name.getText(),
              value && ts.isStringLiteral(value) ? value.text : null,
            ];
          }),
        ),
      );
    }
    ts.forEachChild(node, (child) => walk(child, inside || tag === "S"));
  };
  walk(parse(source), false);
  return found;
}

/** `Button size xl` for every variant or size that no specimen shows. */
export function missingSpecimens(component, componentSource, catalogue) {
  const specimens = catalogue.flatMap((s) => specimensIn(s, component));
  return Object.entries(variantsOf(componentSource)).flatMap(
    ([axis, { fallback, looks }]) => {
      const shown = new Set(
        specimens.map((attributes) =>
          axis in attributes ? attributes[axis] : fallback,
        ),
      );
      const shownLooks = new Set([...shown].map((value) => looks.get(value)));
      return [...looks]
        .filter(([value, look]) => {
          if (shown.has(value)) return false;
          const alias = ALIASES.has(`${component} ${axis} ${value}`);
          return !(alias && shownLooks.has(look));
        })
        .map(([value]) => `${component} ${axis} ${value}`);
    },
  );
}

function main() {
  const folder = join(ROOT, "catalogue");
  const catalogue = readdirSync(folder)
    .filter((file) => file.endsWith(".tsx"))
    .map((file) => readFileSync(join(folder, file), "utf8"));
  const missing = COMPONENTS.flatMap((component) =>
    missingSpecimens(
      component,
      readFileSync(join(ROOT, `src/components/ui/${component}.tsx`), "utf8"),
      catalogue,
    ),
  );
  if (missing.length > 0) {
    console.error("component-catalogue: shown by no specimen\n");
    for (const name of missing) console.error(`  ${name}`);
    console.error(
      "\nAdd a specimen to catalogue/specimens.tsx and its texts to catalogue/pl.json.",
    );
    process.exit(1);
  }
  console.log(
    "component-catalogue: every variant and size of Button and Badge is shown.",
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
