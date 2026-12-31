// @vitest-environment node
/**
 * What must hold: a test that never drives a browser is refused unless the
 * register names it with a reason, and the register only shrinks.
 */
import { symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { check, shrink, testsWithoutPage } from "./check-e2e-opens-page.mjs";
import { makeRepo, runGate } from "./gate-fixture.mjs";

const spec = (body) =>
  `import { test, expect } from "./fixtures/auth";\n${body}`;

describe("testsWithoutPage", () => {
  it.each([
    [
      "a test that takes only the request",
      'async ({ request }) => { await request.get("/x"); }',
    ],
    ["a test that takes nothing", "async () => { expect(1).toBe(1); }"],
    [
      "a page taken and never used",
      "async ({ page, request }) => { await request.get('/x'); }",
    ],
    [
      "a page used for HTTP only",
      "async ({ page }) => { await page.request.get('/x'); }",
    ],
    [
      "a property that is only named page",
      "async ({ request }) => { expect({ page: 1 }.page).toBe(1); }",
    ],
    [
      "the sign-in alone",
      "async ({ authenticatedPage, request }) => { await request.get('/x'); }",
    ],
  ])("names %s", (_name, callback) => {
    const source = spec(`test("t", ${callback});`);
    expect(testsWithoutPage(source, "a.spec.ts")).toEqual(["t"]);
  });

  it.each([
    ["a navigation", 'async ({ page }) => { await page.goto("/"); }'],
    ["a page handed to a helper", "async ({ page }) => { await open(page); }"],
    ["a page in an object", "async ({ page }) => { await open({ page }); }"],
    [
      "a renamed fixture",
      'async ({ page: screen }) => { await screen.goto("/"); }',
    ],
    [
      "a context of its own",
      "async ({ browser }) => { await browser.newContext(); }",
    ],
    [
      "the camera over the page",
      "async ({ camera }) => { await camera.hide(); }",
    ],
    [
      "fixtures taken whole",
      'async (fixtures) => { await fixtures.page.goto("/"); }',
    ],
  ])("passes %s", (_name, callback) => {
    const source = spec(`test("t", ${callback});`);
    expect(testsWithoutPage(source, "a.spec.ts")).toEqual([]);
  });

  it("titles a test by the blocks around it, for each way to declare one", () => {
    const source = spec(`
      test.describe("Outer", () => {
        test.describe.serial("Inner", () => {
          test.only("only", async () => {});
          test.skip("skipped", async () => {});
          test.fixme(\`templated \${1}\`, async () => {});
        });
      });
    `);
    expect(testsWithoutPage(source, "a.spec.ts")).toEqual([
      "Outer › Inner › only",
      "Outer › Inner › skipped",
      "Outer › Inner › templated ${1}",
    ]);
  });

  it("is not misled by a skip condition or a step", () => {
    const source = spec(`
      test.skip(({ browserName }) => browserName === "webkit", "why");
      test("t", async ({ page }) => {
        await test.step("s", async () => { await page.goto("/"); });
      });
    `);
    expect(testsWithoutPage(source, "a.spec.ts")).toEqual([]);
  });

  it("counts a beforeEach for its own block only", () => {
    const source = spec(`
      test.describe("Held", () => {
        test("covered", async ({ request }) => {});
        test.beforeEach(async ({ page }) => { await page.goto("/"); });
        test.describe("Deeper", () => { test("covered too", async () => {}); });
      });
      test("alone", async () => {});
    `);
    expect(testsWithoutPage(source, "a.spec.ts")).toEqual(["alone"]);
  });

  it("reads a title held in a name, inside a loop or a helper", () => {
    const source = spec(`
      export function declare(names) {
        for (const name of names) test(name, async ({ request }) => {});
      }
    `);
    expect(testsWithoutPage(source, "helpers/a.ts")).toEqual(["name"]);
  });

  it("follows an extended test object and a page kept by hand", () => {
    const source = spec(`
      const phone = test.extend({});
      let screen;
      phone.beforeAll(async ({ browser }) => { screen = await browser.newPage(); });
      phone("kept", async () => { await screen.goto("/"); });
      phone("none", async () => {});
    `);
    expect(testsWithoutPage(source, "a.spec.ts")).toEqual(["none"]);
  });
});

const test1 = { file: "tests/e2e/a.spec.ts", title: "t" };
const entry = { ...test1, reason: "Tests the gate itself." };

describe("check", () => {
  it("passes a registered test", () => {
    expect(check([test1], { limit: 1, entries: [entry] })).toEqual([]);
  });

  it.each([
    [
      "an unregistered test",
      [test1],
      { limit: 0, entries: [] },
      "opens no page",
    ],
    [
      "an entry without a reason",
      [test1],
      { limit: 1, entries: [{ ...test1, reason: " " }] },
      "without a reason",
    ],
    [
      "an entry nothing needs",
      [],
      { limit: 1, entries: [entry] },
      "--write-baseline",
    ],
    [
      "a register past its limit",
      [test1],
      { limit: 0, entries: [entry] },
      "only shrinks",
    ],
  ])("fails %s", (_name, found, register, message) => {
    const failures = check(found, register);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain(message);
  });
});

describe("shrink", () => {
  it("drops what the tree no longer needs and lowers the limit", () => {
    const gone = { ...entry, title: "gone" };
    expect(shrink([test1], { limit: 2, entries: [entry, gone] })).toEqual({
      limit: 1,
      entries: [entry],
    });
  });

  it("adds nothing and never raises the limit", () => {
    expect(shrink([test1], { limit: 0, entries: [] })).toEqual({
      limit: 0,
      entries: [],
    });
  });
});

describe("the gate", () => {
  it("refuses a new HTTP test in the browser suite", () => {
    const repo = makeRepo();
    try {
      repo.write({
        "frontend/scripts/e2e-no-page-register.json": {
          limit: 0,
          entries: [],
        },
        "frontend/tests/e2e/a.spec.ts": spec(
          'test("answers 401", async ({ request }) => { await request.get("/x"); });',
        ),
      });
      symlinkSync(
        resolve(import.meta.dirname, "../node_modules"),
        join(repo.frontend, "node_modules"),
      );

      const result = runGate(repo, "check-e2e-opens-page.mjs", {
        siblings: ["test-count-ratchet.mjs"],
      });

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        "tests/e2e/a.spec.ts › answers 401: opens no page",
      );
    } finally {
      repo.cleanup();
    }
  });
});
