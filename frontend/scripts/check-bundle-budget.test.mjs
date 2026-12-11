/**
 * The bundle budget gate reads a built `dist/` the way a browser does. These
 * specs lay out a miniature `dist/` — an entry, the chunks it imports, the
 * lazy App chunk, the language files — and judge the gate by its exit code and
 * the sentence it prints. Random bytes stand in for code that does not
 * compress, so a chunk's gzip size is about its byte size.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { makeRepo, runGate } from "./gate-fixture.mjs";

const KIB = 1024;
/**
 * The budgets the gate itself holds, read from its source: they move a step at
 * a time as the app grows, and what these specs pin is how a verdict is reached,
 * not where the line currently sits.
 */
const BUDGETS = Object.fromEntries(
  [
    ...readFileSync(
      join(import.meta.dirname, "check-bundle-budget.mjs"),
      "utf8",
    )
      .match(/const BUDGETS = \{([^}]*)\}/)[1]
      .matchAll(/(\w+):\s*(\d+)/g),
  ].map(([, name, kib]) => [name, Number(kib)]),
);
/** A chunk of about `kib` KiB gzip, optionally importing sibling chunks. */
const chunk = (kib, imports = []) =>
  `${imports.map((f) => `import "./${f}";`).join("")}/*${randomBytes(kib * KIB).toString("base64")}*/\n`;

const PHONE_BUDGET = {
  modules: ["stats"],
  screens: { receive: { chunks: ["Receive"], budget: { jsKiB: 400 } } },
};

const dist = (extra = {}) => ({
  "frontend/dist/index.html":
    '<html><head><script type="module" src="/assets/index-aaa.js"></script>' +
    '<link rel="modulepreload" href="/assets/shared-bbb.js">' +
    '<link rel="stylesheet" href="/assets/index-aaa.css"></head></html>',
  "frontend/dist/assets/index-aaa.js": chunk(10, ["shared-bbb.js"]),
  "frontend/dist/assets/shared-bbb.js": chunk(10),
  "frontend/dist/assets/index-aaa.css": "body{}",
  "frontend/dist/assets/App-ccc.js": chunk(20),
  "frontend/dist/assets/i18n-core-pl-ddd.js": chunk(5),
  "frontend/dist/assets/i18n-core-en-eee.js": chunk(2),
  "frontend/dist/assets/i18n-module-pl-stats-g-g.js": chunk(5),
  "frontend/dist/assets/i18n-module-en-stats-hhh.js": chunk(2),
  "frontend/dist/assets/Receive-fff.js": chunk(10),
  "frontend/scripts/phone-budget.json": PHONE_BUDGET,
  ...extra,
});

let repo;
afterEach(() => repo?.cleanup());

const run = (files) => {
  repo = makeRepo();
  repo.write(files);
  return runGate(repo, "check-bundle-budget.mjs");
};

describe("check-bundle-budget", () => {
  it("passes a small build and reports first paint for English and another language", () => {
    const { status, stdout } = run(dist());

    expect(status).toBe(0);
    expect(stdout).toMatch(
      new RegExp(
        `ok\\s+initial\\s+\\d+\\.\\d KiB gz\\s+\\(budget ${BUDGETS.initial}\\)`,
      ),
    );
    expect(stdout).toMatch(
      new RegExp(
        `ok\\s+appFirstPaint\\s+\\d+\\.\\d KiB gz\\s+\\(budget ${BUDGETS.appFirstPaint}\\)`,
      ),
    );
    expect(stdout).toMatch(
      new RegExp(
        `ok\\s+signIn\\s+\\d+\\.\\d KiB gz\\s+\\(budget ${BUDGETS.signIn}\\)`,
      ),
    );
    expect(stdout).toMatch(/sign-in, one language per reader: English \d+\.\d/);
    expect(stdout).toMatch(
      /signed in, one language per reader: English \d+\.\d/,
    );
    expect(stdout).toMatch(/pl \d+\.\d/);
    expect(stdout).toMatch(/ok\s+receive/);
  });

  it("charges a non-English reader one language, not the English fallback", () => {
    const polishFirstPaint = (files) =>
      Number(/pl (\d+\.\d) KiB gz/.exec(run(files).stdout)[1]);

    const withSmallEnglish = polishFirstPaint(dist());
    repo.cleanup();
    const withHeavyEnglish = polishFirstPaint(
      dist({ "frontend/dist/assets/i18n-core-en-eee.js": chunk(40) }),
    );

    // English is fetched only when a key misses, so a Polish reader's first
    // paint does not grow with the fallback's size.
    expect(Math.abs(withHeavyEnglish - withSmallEnglish)).toBeLessThan(3);
  });

  const kibOf = (stdout, label) =>
    Number(new RegExp(`${label}\\s+(\\d+\\.\\d)`).exec(stdout)[1]);

  it("charges a module's catalog to the signed-in start, not to sign-in", () => {
    const small = run(dist()).stdout;
    repo.cleanup();
    const heavy = run(
      dist({ "frontend/dist/assets/i18n-module-pl-stats-g-g.js": chunk(40) }),
    ).stdout;
    const grown = (label) => kibOf(heavy, label) - kibOf(small, label);

    expect(grown("appFirstPaint")).toBeGreaterThan(30);
    expect(Math.abs(grown("signIn"))).toBeLessThan(1);
  });

  it("charges nothing for the catalog of a module that is not switched on", () => {
    const offModule = (kib) =>
      dist({
        "frontend/dist/assets/i18n-module-pl-recipes-iii.js": chunk(kib),
      });
    const small = run(offModule(1)).stdout;
    repo.cleanup();
    const heavy = run(offModule(BUDGETS.appFirstPaint));

    expect(heavy.status).toBe(0);
    for (const label of ["appFirstPaint", "ok\\s+receive"]) {
      expect(kibOf(heavy.stdout, label)).toBe(kibOf(small, label));
    }
    // The report still says what an organization with every module on pays.
    const allOn = (stdout) =>
      Number(/instead of 1: .*pl (\d+\.\d)/.exec(stdout)[1]);
    expect(allOn(heavy.stdout) - allOn(small)).toBeGreaterThan(
      BUDGETS.appFirstPaint - 5,
    );
  });

  it("exits 2 when a module named as switched on has no catalog chunk", () => {
    const { status, stderr } = run(
      dist({
        "frontend/scripts/phone-budget.json": {
          ...PHONE_BUDGET,
          modules: ["stats", "renamed"],
        },
      }),
    );

    expect(status).toBe(2);
    expect(stderr).toContain("no i18n-module-*.js chunk for renamed");
  });

  it("prices a signed-out screen from the sign-in start", () => {
    const { stdout } = run(
      dist({
        "frontend/dist/assets/i18n-module-pl-stats-g-g.js": chunk(40),
        "frontend/scripts/phone-budget.json": {
          ...PHONE_BUDGET,
          screens: {
            login: {
              chunks: ["Receive"],
              signedOut: true,
              budget: { jsKiB: 400 },
            },
            receive: { chunks: ["Receive"], budget: { jsKiB: 400 } },
          },
        },
      }),
    );

    expect(
      kibOf(stdout, "ok\\s+receive") - kibOf(stdout, "ok\\s+login"),
    ).toBeGreaterThan(30);
  });

  it("fails when the sign-in start outgrows its budget", () => {
    const { status, stderr } = run(
      dist({
        "frontend/dist/assets/i18n-core-pl-ddd.js": chunk(BUDGETS.signIn),
      }),
    );

    expect(status).toBe(1);
    expect(stderr).toMatch(
      new RegExp(`signIn \\d+\\.\\d > ${BUDGETS.signIn} KiB gz`),
    );
  });

  it("counts the entry's static closure: a chunk the entry imports is paid for", () => {
    const withShared = run(dist());
    const initialWith = Number(
      /initial\s+(\d+\.\d)/.exec(withShared.stdout)[1],
    );
    repo.cleanup();

    const withoutShared = run(
      dist({
        "frontend/dist/index.html":
          '<script type="module" src="/assets/index-aaa.js"></script>',
        "frontend/dist/assets/index-aaa.js": chunk(10),
      }),
    );
    const initialWithout = Number(
      /initial\s+(\d+\.\d)/.exec(withoutShared.stdout)[1],
    );

    expect(initialWith).toBeGreaterThan(initialWithout + 8);
  });

  it("charges a screen only for what first paint has not already paid", () => {
    const { stdout } = run(
      dist({
        "frontend/dist/assets/Receive-fff.js": chunk(10, ["shared-bbb.js"]),
      }),
    );
    const kib = (label) =>
      Number(new RegExp(`${label}\\s+(\\d+\\.\\d)`).exec(stdout)[1]);

    // shared-bbb.js is 10 KiB and is already in `initial`; the screen's own
    // chunk adds about 10 more, not 20.
    expect(kib("receive") - kib("appFirstPaint")).toBeLessThan(15);
    expect(kib("receive") - kib("appFirstPaint")).toBeGreaterThan(8);
  });

  it("counts a chunk the entry and the App tree both import once in first paint", () => {
    const firstPaint = (files) =>
      Number(/appFirstPaint\s+(\d+\.\d)/.exec(run(files).stdout)[1]);

    const apart = firstPaint(dist());
    repo.cleanup();
    const shared = firstPaint(
      dist({
        "frontend/dist/assets/App-ccc.js": chunk(20, ["shared-bbb.js"]),
      }),
    );

    // shared-bbb.js is 10 KiB and already in `initial`; counted again it
    // would put first paint 10 KiB above the build that does not share it.
    expect(Math.abs(shared - apart)).toBeLessThan(3);
  });

  it("fails when the startup path outgrows its budget, and says to find the import", () => {
    const { status, stderr } = run(
      dist({ "frontend/dist/assets/shared-bbb.js": chunk(BUDGETS.initial) }),
    );

    expect(status).toBe(1);
    expect(stderr).toMatch(
      new RegExp(`initial \\d+\\.\\d > ${BUDGETS.initial} KiB gz`),
    );
    expect(stderr).toContain("find the import that walked in");
  });

  it("fails when the signed-in first paint outgrows its budget", () => {
    const { status, stderr } = run(
      dist({ "frontend/dist/assets/App-ccc.js": chunk(BUDGETS.appFirstPaint) }),
    );

    expect(status).toBe(1);
    expect(stderr).toMatch(
      new RegExp(`appFirstPaint \\d+\\.\\d > ${BUDGETS.appFirstPaint} KiB gz`),
    );
  });

  it("fails when a phone screen's own chunks push it over its budget", () => {
    const { status, stderr } = run(
      dist({
        "frontend/scripts/phone-budget.json": {
          ...PHONE_BUDGET,
          screens: { receive: { chunks: ["Receive"], budget: { jsKiB: 20 } } },
        },
      }),
    );

    expect(status).toBe(1);
    expect(stderr).toContain("phone budget");
    expect(stderr).toMatch(/receive \d+\.\d > 20 KiB gz/);
  });

  it("fails when a screen names a chunk the build does not have", () => {
    const { status, stderr } = run(
      dist({
        "frontend/scripts/phone-budget.json": {
          ...PHONE_BUDGET,
          screens: { ghost: { chunks: ["Nowhere"], budget: { jsKiB: 999 } } },
        },
      }),
    );

    expect(status).toBe(1);
    expect(stderr).toContain("ghost: no Nowhere-*.js chunk in dist/assets");
  });

  it("exits 2, not green, when there is no build to measure", () => {
    const { status, stderr } = run({
      "frontend/scripts/phone-budget.json": PHONE_BUDGET,
    });

    expect(status).toBe(2);
    expect(stderr).toContain("index.html not found — build first");
  });

  it("exits 2 when the build has no translation chunk to measure", () => {
    const files = dist();
    delete files["frontend/dist/assets/i18n-core-pl-ddd.js"];
    delete files["frontend/dist/assets/i18n-core-en-eee.js"];

    const { status, stderr } = run(files);

    expect(status).toBe(2);
    expect(stderr).toContain("no i18n-core-*.js chunk in dist/assets");
  });

  it("exits 2 when the build has no module catalog chunk to measure", () => {
    const files = dist();
    delete files["frontend/dist/assets/i18n-module-pl-stats-g-g.js"];
    delete files["frontend/dist/assets/i18n-module-en-stats-hhh.js"];

    const { status, stderr } = run(files);

    expect(status).toBe(2);
    expect(stderr).toContain("no i18n-module-*.js chunk in dist/assets");
  });

  it("exits 2 when the build has no App chunk to measure", () => {
    const files = dist();
    delete files["frontend/dist/assets/App-ccc.js"];

    const { status, stderr } = run(files);

    expect(status).toBe(2);
    expect(stderr).toContain("no App-*.js chunk in dist/assets");
  });
});
