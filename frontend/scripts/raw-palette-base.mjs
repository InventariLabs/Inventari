#!/usr/bin/env node
/**
 * raw-palette-base.mjs
 *
 * The host half of check-raw-palette.mjs. That check judges a change against
 * the line it is merged onto: a module file's raw colour classes may fall,
 * never rise. It runs in the frontend container, which mounts only
 * `frontend/` and has no git, so this step runs on the host, where git is, and
 * writes down what the check compares with: for every module source the
 * change touches, the file's text at the base, or null where the file did not
 * exist there.
 *
 * The range is the merge base of `--base` and HEAD to the working tree, as
 * `check-diff-coverage` reads it: a branch behind its base is not charged
 * with what other branches did to a file it never touched. Untracked files
 * count as new. A file git sees as renamed is compared with its old self; a
 * rename git does not see is a new file.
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
 * The module sources a change touches, from `git diff --name-status -M`
 * and the untracked paths: `{ path, from }`, where `from` is the path the
 * file had at the base, or null for a file that is new there. Deleted files
 * and anything but TypeScript sources are left out.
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
