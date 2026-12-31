// @vitest-environment node
/**
 * What must hold: the ratchet counts every `<table>` written by hand, leaves
 * the shared table and the tests alone, and refuses a file that holds more
 * than recorded.
 */
import { symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { makeRepo, runGate } from "./gate-fixture.mjs";
import { countTables, isScanned } from "./check-hand-built-tables.mjs";

describe("countTables", () => {
  it("counts each table element once", () => {
    expect(
      countTables(
        'export const A = () => (<><table className="w-full"><tbody /></table><table /></>);',
        "a.tsx",
      ),
    ).toBe(2);
  });

  it("does not count the shared table, a comment or a string", () => {
    expect(
      countTables(
        'const s = "<table>";\n// <table>\nexport const A = () => <Table caption="x" />;',
        "a.tsx",
      ),
    ).toBe(0);
  });

  it.each([
    ["src/modules/x/components/List.tsx", true],
    ["src/components/ui/Table.tsx", false],
    ["src/modules/x/components/List.test.tsx", false],
    ["src/test/helpers.tsx", false],
  ])("reads %s: %s", (path, scanned) => {
    expect(isScanned(path)).toBe(scanned);
  });
});

describe("the gate", () => {
  const table = "export const A = () => <table />;\n";
  const run = (repo) =>
    runGate(repo, "check-hand-built-tables.mjs", {
      args: ["--baseline"],
      siblings: ["test-count-ratchet.mjs"],
    });

  it("passes what is recorded and refuses a table beyond it", () => {
    const repo = makeRepo();
    try {
      repo.write({
        "frontend/scripts/hand-built-tables-baseline.json": { "src/A.tsx": 1 },
        "frontend/src/A.tsx": table,
      });
      symlinkSync(
        resolve(import.meta.dirname, "../node_modules"),
        join(repo.frontend, "node_modules"),
      );
      expect(run(repo).status).toBe(0);

      repo.write({ "frontend/src/B.tsx": table });
      const failed = run(repo);
      expect(failed.status).toBe(1);
      expect(failed.stderr).toContain(
        "src/B.tsx: 1 hand-built tables, 0 recorded",
      );
    } finally {
      repo.cleanup();
    }
  });
});
