import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { makeRepo, runGate } from "./gate-fixture.mjs";

const SCHEMA = `export interface paths {
    "/api/v1/things": {
        get: operations["list"];
        put?: never;
        post: operations["create"];
    };
    "/api/v1/things/{thing_id}": {
        get?: never;
        put: operations["update"];
        post?: never;
    };
    "/api/v1/things/{thing_id}/add": {
        get: operations["add"];
    };
    "/api/v1/things/my": {
        get: operations["mine"];
    };
}
`;

let repo;
let exampleRoot;

beforeEach(() => {
  repo = makeRepo();
  repo.write({
    "frontend/src/types/api-generated.ts": SCHEMA,
    "frontend/src/lib/things.ts": "export const listThings = () => [];\n",
    "frontend/src/lib/barrel.ts": 'export * from "./things";\n',
  });
  // The script reads the example modules of the checkout this variable names.
  exampleRoot = process.env.INVENTARI_REPO_ROOT;
  process.env.INVENTARI_REPO_ROOT = repo.root;
});

afterEach(() => {
  if (exampleRoot === undefined) delete process.env.INVENTARI_REPO_ROOT;
  else process.env.INVENTARI_REPO_ROOT = exampleRoot;
  repo.cleanup();
});

/** Run the gate over one test file, `typescript` found where this tree has it. */
function check(body) {
  repo.write({
    "frontend/src/a.test.ts": `import { http } from "msw";\n${body}\n`,
  });
  return runGate(repo, "check-test-mocks.mjs", {
    patch: {
      "check-test-mocks.mjs": (text) =>
        text.replace(
          'from "typescript"',
          `from "${import.meta.resolve("typescript")}"`,
        ),
    },
  });
}

describe("check-test-mocks: handlers", () => {
  it("passes routes the API serves, however the test writes them", () => {
    const run = check(`
      const BASE = "/api/v1/things";
      http.get("*/api/v1/things", () => {});
      http.post("http://localhost:3000/api/v1/things?x=1", () => {});
      http.put(\`\${BASE}/:id\`, () => {});
      http.put(\`\${BASE}/t-1\`, () => {});
      http.get("/api/v1/things/*/add", () => {});
      http.all("*/things/my", () => {});
      http.get("https://elsewhere.example/nothing", () => {});
    `);

    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });

  it.each([
    ['http.get("/api/v1/nothing", () => {});', "no such route"],
    ['http.get("/api/things", () => {});', "no such route"],
    ['http.get("*/api/v1/things/lookup/:code", () => {});', "no such route"],
    ['http.patch("/api/v1/things/:id", () => {});', "the API takes PUT"],
    // The literal route wins over the parameter that would also take "my".
    ['http.put("*/things/my", () => {});', "the API takes GET"],
    ['const at = "/api/v1/gone"; http.get(at, () => {});', "no such route"],
    ['http[verb]("*/api/v1/gone", () => {});', "no such route"],
  ])("fails on %s", (handler, message) => {
    const run = check(handler);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain("src/a.test.ts:2");
    expect(run.stderr).toContain(message);
  });

  it("takes a route an example module declares", () => {
    repo.write({
      "examples/some_trade/backend/router.py":
        "@router.put('/recipes/{recipe_id}', response_model=R)\n",
    });

    expect(
      check('http.put("*/api/v1/some-trade/recipes/:id", () => {});').status,
    ).toBe(0);
    expect(
      check('http.get("*/api/v1/some-trade/recipes/:id", () => {});').status,
    ).toBe(1);
  });

  it("does not pass when it found no handler to compare", () => {
    expect(check("").status).toBe(2);
  });
});

describe("check-test-mocks: vi.mock", () => {
  const handled = 'http.get("/api/v1/things", () => {});\n';

  it("passes modules and exports that exist", () => {
    const run = check(`${handled}
      vi.mock("@/lib/things", () => ({ listThings: vi.fn() }));
      vi.mock("./lib/barrel", async (original) => {
        return { ...(await original()), listThings: vi.fn() };
      });
    `);

    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });

  it.each([
    ['vi.mock("@/lib/gone", () => ({}));', "no such module"],
    ['vi.mock("no-such-package");', "no such module"],
    [
      'vi.mock("@/lib/things", () => ({ useGone: 1 }));',
      'it exports no "useGone"',
    ],
    [
      'const stubs = { useGone: 1 }; vi.mock("@/lib/barrel", () => stubs);',
      'it exports no "useGone"',
    ],
  ])("fails on %s", (mock, message) => {
    const run = check(`${handled}${mock}`);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain(message);
  });
});
