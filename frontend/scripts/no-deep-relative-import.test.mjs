// @vitest-environment node
/**
 * The local rule that sends an import three levels up through the `@/` alias.
 * Runs the project's real ESLint config over inline code, so the rule and its
 * registration for the tree are exercised together.
 */
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd(); // vitest runs from frontend/
const RULE = "local-rules/no-deep-relative-import";

// A child `eslint` process rather than the ESLint API: eslint.config.js
// resolves its JSON files through import.meta.url, which vitest rewrites.
function refusedLines(file, lines) {
  const run = spawnSync(
    "npx",
    ["eslint", "--stdin", "--stdin-filename", resolve(ROOT, file), "-f", "json"],
    { cwd: ROOT, input: lines.join("\n"), encoding: "utf8" },
  );
  const [result] = JSON.parse(run.stdout);
  return result.messages.filter((m) => m.ruleId === RULE).map((m) => m.line);
}

describe("local-rules/no-deep-relative-import", () => {
  it("refuses every form of import three or more levels up", () => {
    expect(
      refusedLines("src/modules/items/pages/__probe.ts", [
        'import { a } from "../../../lib/a";',
        'export { b } from "../../../lib/b";',
        'export * from "../../../../lib/c";',
        'export const d = () => import("../../../lib/d");',
        'export type E = import("../../../lib/e").E;',
        "export const f = a;",
      ]),
    ).toEqual([1, 2, 3, 4, 5]);
  });

  it("refuses a deep module mock in a test file", () => {
    expect(
      refusedLines("src/modules/items/pages/__probe.test.ts", [
        'vi.mock("../../../lib/a", () => ({}));',
        'await vi.importActual("../../../lib/a");',
      ]),
    ).toEqual([1, 2]);
  });

  it("accepts the alias, two levels up, and a file-system path", () => {
    expect(
      refusedLines("src/modules/items/pages/__probe.ts", [
        'import { a } from "@/lib/a";',
        'import { b } from "../../shared/b";',
        'export const c = [a, b, resolve(HERE, "../../../../backend")];',
      ]),
    ).toEqual([]);
  });
});
