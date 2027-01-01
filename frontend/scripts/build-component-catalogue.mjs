#!/usr/bin/env node
/**
 * build-component-catalogue.mjs
 *
 * Writes the catalogue of the shared controls (`frontend/catalogue/`) into a
 * folder, as two files:
 *   - `catalogue.html`, the controls of `src/components/ui` with the product's
 *     styles, fonts and Polish texts, everything inline;
 *   - `catalogue.json`, the commit and the list of elements, each saying in how
 *     many files of the program its controls are imported, tests left out.
 *
 * Needs `node_modules` and git, not a running stack. Run through
 * `make component-catalogue OUT=<folder>`.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const SHARED = "components/ui/";
const SDKS = ["module-sdk.ts", "module-public-sdk.ts"];
const TEST_CODE = /(^|\/)(test|__tests__|__mocks__)\/|\.(test|spec)\.tsx?$/;

const parse = (path) =>
  ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

/** The shared control a specifier names (`Button`), or null. */
function controlNamed(src, from, specifier) {
  let path;
  if (specifier.startsWith("@/")) path = specifier.slice(2);
  else if (specifier.startsWith("."))
    path = relative(src, resolve(dirname(from), specifier))
      .split(sep)
      .join("/");
  else return null;
  return path.startsWith(SHARED) ? path.slice(SHARED.length) : null;
}

/** What a module imports of the controls comes through the SDK files. */
function sdkExports(src) {
  const exported = new Map();
  for (const file of SDKS) {
    const path = join(src, file);
    if (!existsSync(path)) continue;
    for (const statement of parse(path).statements) {
      if (!ts.isExportDeclaration(statement) || statement.isTypeOnly) continue;
      const from = statement.moduleSpecifier?.text;
      const control = from && controlNamed(src, path, from);
      if (!control || !statement.exportClause?.elements) continue;
      for (const element of statement.exportClause.elements) {
        exported.set(element.name.text, control);
      }
    }
  }
  return exported;
}

/** `Button` → how many files of the program import it. */
export function countImporters(src) {
  const throughSdk = sdkExports(src);
  const importers = new Map();
  for (const entry of readdirSync(src, { recursive: true })) {
    const file = entry.split(sep).join("/");
    if (!/\.tsx?$/.test(file) || TEST_CODE.test(file)) continue;
    const path = join(src, file);
    for (const statement of parse(path).statements) {
      if (!ts.isImportDeclaration(statement)) continue;
      const clause = statement.importClause;
      if (!clause || clause.phaseModifier === ts.SyntaxKind.TypeKeyword)
        continue;
      const from = statement.moduleSpecifier.text;
      const named = clause.namedBindings?.elements ?? [];
      const controls = /^@\/module(-public)?-sdk$/.test(from)
        ? named
            .filter((e) => !e.isTypeOnly)
            .map((e) => throughSdk.get((e.propertyName ?? e.name).text))
        : [controlNamed(src, path, from)];
      for (const control of controls) {
        if (!control) continue;
        if (!importers.has(control)) importers.set(control, new Set());
        importers.get(control).add(file);
      }
    }
  }
  return new Map([...importers].map(([name, files]) => [name, files.size]));
}

/** The list of elements, each `{Button}` of a sentence replaced by its count. */
export function catalogueIndex(groups, counts, commit) {
  const files = (control) => {
    const count = counts.get(control);
    if (!count)
      throw new Error(`Nothing imports a shared control {${control}}`);
    return count === 1 ? "1 pliku" : `${count} plikach`;
  };
  return {
    commit,
    groups: groups.map(({ name, elements }) => ({
      name,
      elements: elements.map((element) => ({
        id: element.id,
        name: element.name,
        sentence: element.sentence.replace(/\{(\w+)\}/g, (_, c) => files(c)),
        window: element.window === true,
      })),
    })),
  };
}

/** One document holding the script and the styles. */
export function page(script, styles) {
  // Neither may appear in an inline script: the first ends it, the second can
  // keep its closing tag from ending it.
  const inline = script
    .replace(/<\/(script)/gi, "<\\/$1")
    .replace(/<!--/g, "<\\!--");
  return [
    "<!doctype html>",
    '<html lang="pl">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<style>${styles}</style>`,
    "</head>",
    "<body>",
    '<div id="root"></div>',
    `<script>${inline}</script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

async function bundle() {
  const [{ build }, { default: react }, { default: tailwind }] =
    await Promise.all([
      import("vite"),
      import("@vitejs/plugin-react"),
      import("tailwindcss"),
    ]);
  const { default: autoprefixer } = await import("autoprefixer");
  const { default: theme } = await import("../tailwind.config.js");
  const src = join(ROOT, "src");
  const catalogue = join(ROOT, "catalogue");

  const { output } = await build({
    configFile: false,
    root: ROOT,
    publicDir: false,
    // Warnings here are the bundler's own notes on a format the app never uses.
    logLevel: "error",
    plugins: [react()],
    resolve: {
      alias: [
        { find: "@/i18n/config", replacement: join(catalogue, "i18n.ts") },
        { find: "@", replacement: src },
        // The stylesheet's fonts, found so that they can be inlined.
        { find: /^\/fonts\//, replacement: join(ROOT, "public/fonts/") },
      ],
    },
    css: {
      postcss: {
        plugins: [
          tailwind({
            ...theme,
            content: [
              join(src, "**/*.{ts,tsx}"),
              join(catalogue, "*.{ts,tsx}"),
            ],
          }),
          autoprefixer(),
        ],
      },
    },
    build: {
      write: false,
      cssCodeSplit: false,
      modulePreload: false,
      assetsInlineLimit: () => true,
      chunkSizeWarningLimit: Infinity,
      rollupOptions: {
        input: join(catalogue, "main.tsx"),
        output: { format: "iife", codeSplitting: false },
      },
    },
  });

  const script = output.filter((file) => file.type === "chunk");
  const styles = output.filter((file) => file.fileName.endsWith(".css"));
  if (script.length !== 1 || styles.length !== 1) {
    const names = output.map((file) => file.fileName).join(", ");
    throw new Error(`Expected one script and one stylesheet, got ${names}`);
  }
  return page(script[0].code, styles[0].source);
}

async function main(argv) {
  const out = argv[argv.indexOf("--out") + 1];
  if (!argv.includes("--out") || !out) {
    console.error("usage: build-component-catalogue.mjs --out <folder>");
    return 2;
  }
  const { groups } = JSON.parse(
    readFileSync(join(ROOT, "catalogue/pl.json"), "utf8"),
  );
  const commit = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: ROOT,
    encoding: "utf8",
  }).trim();
  const index = catalogueIndex(
    groups,
    countImporters(join(ROOT, "src")),
    commit,
  );
  const html = await bundle();
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "catalogue.html"), html);
  writeFileSync(
    join(out, "catalogue.json"),
    `${JSON.stringify(index, null, 2)}\n`,
  );
  console.log(`Catalogue written to ${resolve(out)}`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // React's production build; set before vite reads it.
  process.env.NODE_ENV = "production";
  process.exit(await main(process.argv.slice(2)));
}
