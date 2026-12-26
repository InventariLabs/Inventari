#!/usr/bin/env node
/**
 * raw-palette-base.mjs
 *
 * The host half of check-raw-palette.mjs, whose container mounts only
 * `frontend/` and has no git. For every module source the change touches, it
 * writes the file's text at the base, or null where it did not exist.
 *
 * The range is the merge base of `--base` and HEAD to the working tree, so a
 * branch behind its base is not charged with others' changes. Untracked files
 * are new. A rename git detects is compared with the old file; otherwise it is
 * new.
 *
 *   node frontend/scripts/raw-palette-base.mjs --base <ref> --out <file>
 *
 * Exit 2 when the base cannot be read: the check must not pass on nothing.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const SCOPE = "src/modules";

function git(...args) {
  return execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * The TypeScript module sources a change touches, deleted ones left out, from
 * `git diff --name-status -M` and the untracked paths: `{ path, from }`, `from`
 * being the path at the base, or null for a new file.
 */
export function touchedSources(nameStatus, untracked) {
  const source = (path) => /\.tsx?$/.test(path);
  const touched = [];
  for (const line of nameStatus.split("\n")) {
    if (!line) continue;
    const [status, first, second] = line.split("\t");
    const kind = status[0];
    if (kind === "D") continue;
    if (kind === "R") {
      if (source(second)) touched.push({ path: second, from: first });
    } else if (kind === "A" || kind === "C") {
      if (source(second ?? first))
        touched.push({ path: second ?? first, from: null });
    } else if (source(first)) {
      touched.push({ path: first, from: first });
    }
  }
  for (const path of untracked.split("\n")) {
    if (path && source(path)) touched.push({ path, from: null });
  }
  return touched;
}

/** What check-raw-palette.mjs reads with `--base`. Throws when git cannot. */
export function baseSnapshot(ref) {
  const mergeBase = git("merge-base", ref, "HEAD").trim();
  const touched = touchedSources(
    git(
      "diff",
      "--name-status",
      "-M",
      "--relative",
      "--no-color",
      mergeBase,
      "--",
      SCOPE,
    ),
    git("ls-files", "--others", "--exclude-standard", "--", SCOPE),
  );
  return {
    ref,
    mergeBase,
    files: touched.map(({ path, from }) => ({
      path,
      from,
      before: from === null ? null : git("show", `${mergeBase}:./${from}`),
    })),
  };
}

function main(argv) {
  const option = (name) => {
    const at = argv.indexOf(name);
    return at === -1 ? undefined : argv[at + 1];
  };
  const ref = option("--base");
  const out = option("--out");
  if (!ref || !out) {
    console.error("usage: raw-palette-base.mjs --base <ref> --out <file>");
    return 2;
  }
  let snapshot;
  try {
    snapshot = baseSnapshot(ref);
  } catch (error) {
    console.error(
      `raw palette: cannot read the changes since ${ref}: ${error.stderr?.trim() || error.message}\n` +
        "Fetch it, or name another base with DIFF_BASE_REF=<ref>.",
    );
    return 2;
  }
  writeFileSync(out, JSON.stringify(snapshot) + "\n");
  console.log(
    `raw palette: ${snapshot.files.length} module source(s) changed since ${ref} (${snapshot.mergeBase.slice(0, 10)}).`,
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = main(process.argv.slice(2));
}
