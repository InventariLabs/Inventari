// @vitest-environment node
/**
 * The local rule that sends every read of a server error through `lib/errors`.
 * Runs the project's real ESLint config over inline code, so the rule and its
 * registration for the tree are exercised together.
 */
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd(); // vitest runs from frontend/
const RULE = "local-rules/no-hand-read-error-response";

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

const HAND_READS = [
  "export const a = (e: any) => e.response.data.detail;",
  "export const b = (e: any) => e?.response?.status === 409;",
  "export const c = (e: unknown) => (e as AxiosError).response?.data;",
  "export const d = (e: any) => e.response!.status;",
  "export const f = (e: any) => {",
  "  const { data } = e.response;",
  "  return data;",
  "};",
];

describe("local-rules/no-hand-read-error-response", () => {
  it("refuses every way of reading a refusal by hand", () => {
    expect(
      refusedLines("src/modules/items/pages/__probe.ts", HAND_READS),
    ).toEqual([1, 2, 3, 4, 6]);
  });

  it("leaves a successful answer and the readers themselves alone", () => {
    expect(
      refusedLines("src/modules/items/pages/__probe.ts", [
        "export const a = async (get: any) => (await get()).data;",
        "export const b = (response: any) => [response.data, response.status];",
        "export const c = (keys: any, token: string) => keys.response(token);",
      ]),
    ).toEqual([]);
    expect(refusedLines("src/lib/__probe.ts", HAND_READS)).toEqual([]);
  });
});
