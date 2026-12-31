// @vitest-environment node
/**
 * What must hold: no source file turns a typed comma into a point on its own,
 * and a listed file may not gain one more than it is listed with.
 */
import { symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { makeRepo, runGate } from "./gate-fixture.mjs";
import { commaReplacements } from "./check-typed-decimal.mjs";

const blind = 'const n = text.trim().replace(",", ".");\n';

describe("commaReplacements", () => {
  it.each([
    ["a string pattern", 'text.replace(",", ".")'],
    ["every comma", 'text.replaceAll(",", ".")'],
    ["a global regex", 'text.replace(/,/g, ".")'],
    ["a class holding a comma", 'text.replace(/[.,]/, ".")'],
    ["a call over several lines", "text.replace(\n  ',',\n  '.',\n)"],
  ])("sees %s", (_name, source) => {
    expect(commaReplacements(source, "a.ts")).toHaveLength(1);
  });

  it.each([
    ["the other direction", 'text.replace(".", ",")'],
    ["a comma removed", 'text.replace(/,/g, "")'],
    ["another character", 'text.replace("-", ".")'],
    ["a comment", '// text.replace(",", ".")'],
  ])("passes %s", (_name, source) => {
    expect(commaReplacements(source, "a.ts")).toEqual([]);
  });
});

describe("check-typed-decimal", () => {
  it("refuses a new file, and one more in a listed file", () => {
    const repo = makeRepo();
    const run = () =>
      runGate(repo, "check-typed-decimal.mjs", {
        siblings: ["test-count-ratchet.mjs"],
      });
    try {
      repo.write({
        "frontend/src/utils/formatters.ts": blind,
        "frontend/src/lib/csv.ts": blind,
        "frontend/src/a.test.ts": blind,
      });
      symlinkSync(
        resolve(import.meta.dirname, "../node_modules"),
        join(repo.frontend, "node_modules"),
      );
      expect(run().status).toBe(0);

      repo.write({ "frontend/src/Price.tsx": blind });
      const planted = run();
      expect(planted.status).toBe(1);
      expect(planted.stderr).toContain("src/Price.tsx");

      repo.write({
        "frontend/src/Price.tsx": "export {};\n",
        "frontend/src/lib/csv.ts": blind + blind,
      });
      const grown = run();
      expect(grown.status).toBe(1);
      expect(grown.stderr).toContain("src/lib/csv.ts");
    } finally {
      repo.cleanup();
    }
  });
});
