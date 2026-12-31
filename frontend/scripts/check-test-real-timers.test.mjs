// @vitest-environment node
/**
 * What must hold: the ratchet counts the waits on a real timer in unit-test
 * code, not the turns of the event loop, and refuses a file that holds more of
 * them than recorded.
 */
import { symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { makeRepo, runGate } from "./gate-fixture.mjs";
import { countRealWaits } from "./check-test-real-timers.mjs";

describe("countRealWaits", () => {
  it.each([
    ["a sleep", "await new Promise((r) => setTimeout(r, 600));"],
    [
      "a sleep over several lines",
      "await new Promise((resolve) => {\n  setTimeout(resolve, 20);\n});",
    ],
    ["a delay held in a name", "await new Promise((r) => setTimeout(r, ms));"],
    ["a window timer", "new Promise((r) => window.setTimeout(r, 5));"],
    ["a globalThis timer", "new Promise((r) => globalThis.setTimeout(r, 5));"],
    ["an interval", "new Promise((r) => { setInterval(r, 10); });"],
    [
      "a sleep inside a mock",
      "fn.mockImplementation(() => new Promise((r) => setTimeout(() => r(1), 9)));",
    ],
    ["msw's realistic delay", 'import { delay } from "msw";\nawait delay();'],
    ["msw's timed delay", 'import { delay } from "msw";\nawait delay(100);'],
    [
      "msw's delay under another name",
      'import { delay as wait } from "msw";\nawait wait("real");',
    ],
    [
      "node's promise timer",
      'import { setTimeout } from "node:timers/promises";\nawait setTimeout(50);',
    ],
  ])("counts %s once", (_name, source) => {
    expect(countRealWaits(source, "a.test.tsx")).toBe(1);
  });

  it.each([
    ["a turn of the loop", "new Promise((r) => setTimeout(r, 0));"],
    ["a timer with no delay", "new Promise((r) => setTimeout(r));"],
    ["a timer nobody waits for", "const id = setTimeout(close, 500);"],
    ["msw's delay of zero", 'import { delay } from "msw";\nawait delay(0);'],
    [
      "a response held back for good",
      'import { delay } from "msw";\nawait delay("infinite");',
    ],
    ["another function named delay", "await delay(100);"],
    [
      "node's promise timer with no delay",
      'import { setTimeout } from "timers/promises";\nawait setTimeout(0);',
    ],
    ["a mention in a comment", "// new Promise((r) => setTimeout(r, 5))\n"],
  ])("ignores %s", (_name, source) => {
    expect(countRealWaits(source, "a.test.tsx")).toBe(0);
  });

  it("counts every one", () => {
    const sleep = "await new Promise((r) => setTimeout(r, 5));\n";
    expect(countRealWaits(sleep.repeat(3), "a.test.ts")).toBe(3);
  });
});

describe("the gate", () => {
  const sleep = "await new Promise((r) => setTimeout(r, 600));\n";
  const run = (repo) =>
    runGate(repo, "check-test-real-timers.mjs", {
      args: ["--baseline"],
      siblings: ["test-count-ratchet.mjs"],
    });

  it("refuses a new file that sleeps, and takes it back when it stops", () => {
    const repo = makeRepo();
    try {
      repo.write({
        "frontend/scripts/test-real-timers-baseline.json": {},
        "frontend/src/a.test.ts": sleep,
        "frontend/src/a.ts": sleep,
      });
      symlinkSync(
        resolve(import.meta.dirname, "../node_modules"),
        join(repo.frontend, "node_modules"),
      );

      const failed = run(repo);
      expect(failed.status).toBe(1);
      expect(failed.stderr).toContain(
        "src/a.test.ts: 1 real-timer waits, 0 recorded",
      );
      expect(failed.stderr).not.toContain("src/a.ts:");

      repo.write({ "frontend/src/a.test.ts": "await settle();\n" });
      expect(run(repo).status).toBe(0);
    } finally {
      repo.cleanup();
    }
  });
});
