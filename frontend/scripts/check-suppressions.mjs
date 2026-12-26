#!/usr/bin/env node
/**
 * check-suppressions.mjs
 *
 * Every active suppression needs an owner and a reason, and one that waits for
 * a fix needs a date too; one right by design (a generated file nothing
 * imports) carries none.
 *
 * The register, suppressions.json, is kept apart from the baselines and never
 * written by `--write-baseline`, so regeneration cannot lose a record; a record
 * whose entry is gone is reported as removable.
 *
 * A passed date only warns: failing would block whoever commits that day, not
 * the owner (in a public repository, maybe an outside contributor), and turn
 * every released version red for good.
 *
 *   node check-suppressions.mjs        # fail on unrecorded, unowned or unreasoned; warn on a passed date
 *   node check-suppressions.mjs --list # print what is currently silenced
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const REGISTER_PATH = resolve(ROOT, "scripts/suppressions.json");

/**
 * Where suppressions live and how to read them. The register is keyed
 * `<source>::<entry>`, which names the finding, not its position, and so
 * survives a baseline regeneration.
 */
const SOURCES = [
  {
    name: "knip.json:ignore",
    file: "knip.json",
    read: (data) => data.ignore ?? [],
  },
  {
    name: "knip-baseline",
    file: "scripts/knip-baseline.json",
    read: (data) => data.issues ?? [],
  },
  {
    name: "route-reachability-baseline",
    file: "scripts/route-reachability-baseline.json",
    read: (data) => data.unreachable ?? [],
  },
  {
    name: "reachability-baseline",
    file: "scripts/reachability-baseline.json",
    read: (data) => data.unreachable ?? [],
  },
  {
    name: "i18n-keys-baseline",
    file: "scripts/i18n-keys-baseline.json",
    read: (data) => [
      ...(data.violations ?? []),
      ...(data.plural ?? []),
      ...(data.unused ?? []),
    ],
  },
];

/**
 * knip.json is JSONC, with comments also after a value. Scanned rather than
 * matched: a pattern cannot tell a comment from `//` inside a path string.
 */
export function stripJsonc(text) {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      out += char;
      if (char === "\\") out += text[++i] ?? "";
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }
    if (char === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    out += char;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

function readJsonc(path) {
  return JSON.parse(stripJsonc(readFileSync(path, "utf8")));
}

export function collectSuppressions(sources, load) {
  const found = [];
  for (const source of sources) {
    const data = load(source.file);
    if (!data) continue;
    for (const entry of source.read(data)) {
      found.push({
        id: `${source.name}::${entry}`,
        source: source.name,
        entry,
      });
    }
  }
  return found;
}

export function auditRegister(suppressions, register, today) {
  const errors = [];
  const warnings = [];
  const recorded = register.suppressions ?? {};
  for (const { id, source, entry } of suppressions) {
    const record = recorded[id];
    if (!record) {
      errors.push(
        `${source} silences "${entry}" with no record in suppressions.json. ` +
          `Add { "owner", "reason" } under "${id}", and "expires" if it waits for a fix — or remove the suppression.`,
      );
      continue;
    }
    if (!record.owner)
      errors.push(`suppressions.json → "${id}": names nobody.`);
    if (!record.reason)
      errors.push(`suppressions.json → "${id}": gives no reason.`);
    if (record.expires == null) continue; // right by design
    const expires = new Date(record.expires);
    if (Number.isNaN(expires.valueOf()))
      errors.push(
        `suppressions.json → "${id}": expires must be a YYYY-MM-DD date, ` +
          "or absent when the suppression is right by design.",
      );
    else if (expires < today)
      warnings.push(
        `suppressions.json → "${id}" expired on ${record.expires} — ` +
          `${record.owner ?? "nobody"} was to decide. Resolve it, or move the date ` +
          "in a commit that says what was deferred and why. Nothing is refused.",
      );
  }
  const live = new Set(suppressions.map((s) => s.id));
  const stale = Object.keys(recorded).filter((id) => !live.has(id));
  return { errors, warnings, stale };
}

function main() {
  const load = (file) => {
    const path = resolve(ROOT, file);
    return existsSync(path) ? readJsonc(path) : null;
  };
  const suppressions = collectSuppressions(SOURCES, load);

  if (process.argv.includes("--list")) {
    for (const { id } of suppressions) console.log(id);
    process.exit(0);
  }

  const register = existsSync(REGISTER_PATH)
    ? JSON.parse(readFileSync(REGISTER_PATH, "utf8"))
    : { suppressions: {} };
  const { errors, warnings, stale } = auditRegister(
    suppressions,
    register,
    new Date(),
  );

  if (stale.length > 0) {
    console.log(
      `${stale.length} record(s) in suppressions.json no longer silence anything and can be removed:`,
    );
    for (const id of stale) console.log(`  - ${id}`);
  }

  // A workflow command, so CI shows it as an annotation; locally it is a line.
  for (const warning of warnings)
    console.log(
      `::warning file=frontend/scripts/suppressions.json,title=Suppression past its date::${warning}`,
    );

  if (errors.length > 0) {
    console.error(
      `\nSuppressions without a record, an owner or a reason (${errors.length}):`,
    );
    for (const error of errors) console.error(`  - ${error}`);
    process.exit(1);
  }

  console.log(
    `Every one of the ${suppressions.length} active suppression(s) has an owner and a reason` +
      (warnings.length ? ` (${warnings.length} past their date, above).` : "."),
  );
  process.exit(0);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
