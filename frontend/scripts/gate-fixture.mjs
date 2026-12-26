/**
 * A scratch `frontend/` tree for running a gate script as `npm run` does.
 *
 * A gate finds its root from `import.meta.url`, so a spec copies it into
 * `<tmp>/frontend/scripts/`, runs it as a process and asserts what CI sees: exit
 * code and output.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const SCRIPTS = import.meta.dirname;

/** A fresh scratch repo: `<root>/frontend/` (where gates run) beside `<root>/backend/`. */
export function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), "gate-"));
  mkdirSync(join(root, "frontend", "scripts"), { recursive: true });
  return {
    root,
    frontend: join(root, "frontend"),
    /** Write files, keyed by path relative to the repo root; strings or objects (as JSON). */
    write(files) {
      for (const [rel, content] of Object.entries(files)) {
        const target = join(root, rel);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(
          target,
          typeof content === "string"
            ? content
            : `${JSON.stringify(content, null, 2)}\n`,
        );
      }
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/**
 * Copy `script` (and the sibling files it imports) next to the fixture and run it.
 *
 * `siblings` are files or directories under `scripts/`; test files are left out.
 * `patch` maps a path under `scripts/` to a function from its copied text to the
 * text to run, for a spec that needs a gate input unlike the shipped one.
 */
export function runGate(
  repo,
  script,
  { args = [], siblings = [], nodeArgs = [], patch = {} } = {},
) {
  for (const name of [script, ...siblings]) {
    cpSync(join(SCRIPTS, name), join(repo.frontend, "scripts", name), {
      recursive: true,
      filter: (source) => !source.endsWith(".test.mjs"),
    });
  }
  for (const [name, edit] of Object.entries(patch)) {
    const target = join(repo.frontend, "scripts", name);
    writeFileSync(target, edit(readFileSync(target, "utf8")));
  }
  const result = spawnSync(
    process.execPath,
    [...nodeArgs, join(repo.frontend, "scripts", script), ...args],
    {
      cwd: repo.frontend,
      encoding: "utf8",
    },
  );
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}
