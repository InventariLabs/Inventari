/**
 * What must hold: a response type written at a call promises nothing the route's
 * schema does not, and the baseline of the calls that do can only shrink.
 */
import { readFileSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { makeRepo, runGate } from "./gate-fixture.mjs";
import { findingsOf, matchRoutes } from "./check-api-response-types.mjs";

const SCHEMA = `
export interface components {
  schemas: {
    Thing: {
      id: string;
      name: string | null;
      note?: string;
      kind: string;
      tags: { label: string }[];
    };
    Page: { items: components["schemas"]["Thing"][]; total: number };
    Count: { total: number };
  };
}
type Json<T> = { responses: { 200: { content: { "application/json": T } } } };
type NoBody = { responses: { 204: { content?: never } } };
export interface paths {
  "/api/v1/things": {
    get: Json<components["schemas"]["Page"]>;
    post: Json<components["schemas"]["Thing"]>;
  };
  "/api/v1/things/count": { get: Json<components["schemas"]["Count"]> };
  "/api/v1/things/{thing_id}": {
    get: Json<components["schemas"]["Thing"]>;
    delete: NoBody;
  };
  "/api/v1/things/export": { get: Json<unknown> };
}
`;

const CLIENT = `
type Client = {
  get<T = any>(url: string, config?: object): Promise<{ data: T }>;
  post<T = any>(url: string, body?: object): Promise<{ data: T }>;
  delete<T = any>(url: string): Promise<{ data: T }>;
};
export declare const api: Client;
export declare function getEveryPage<T>(url: string): Promise<T[]>;
`;

const call = (body) => `
import { api, getEveryPage } from "./client";
import type { components } from "../types/api-generated";
type Thing = components["schemas"]["Thing"];
export async function run(id: string, options: { responseType: "blob" }) {
  ${body}
}
`;

const HOLDS = {
  schema: "await api.get<Thing>(`/things/${id}`);",
  fewerFields: "await api.get<{ id: string }>(`/things/${id}`);",
  widerValue: "await api.get<{ note?: string | null }>(`/things/${id}`);",
  nothingPromised: "await api.get<unknown>(`/things/${id}`);",
  noBody: "return api.delete(`/things/${id}`);",
  discarded: "await api.post(`/things`, {});",
  everyPage: 'return getEveryPage<Thing>("/things");',
  queryString: 'await api.get<{ total: number }>("/things/count?q=a");',
  binary: "return api.get<Blob>(`/things/export`, options);",
};

const DIFFERS = {
  extraField: [
    "await api.get<Thing & { total: number }>(`/things/${id}`);",
    "answer.total: not in the answer",
  ],
  nullable: [
    "await api.get<{ name: string }>(`/things/${id}`);",
    "answer.name: may be null",
  ],
  absent: [
    "await api.get<{ note: string }>(`/things/${id}`);",
    "answer.note: may be absent",
  ],
  narrower: [
    'await api.get<{ kind: "box" | "bag" }>(`/things/${id}`);',
    'answer.kind: declared "box" | "bag", the schema says string',
  ],
  nested: [
    "await api.get<{ tags: { colour: string }[] }>(`/things/${id}`);",
    "answer.tags[].colour: not in the answer",
  ],
  listForOne: [
    "await api.get<string[]>(`/things/${id}`);",
    "answer: declared string[], the schema says",
  ],
  literalSegment: [
    'await api.get<Thing>("/things/count");',
    "answer.id: not in the answer",
  ],
  pageElement: [
    'return getEveryPage<{ total: number }>("/things");',
    "item.total: not in the answer",
  ],
  untyped: ["return api.get(`/things/${id}`);", "no type argument"],
  noRoute: ['await api.get<Thing>("/nothing");', "no route of the schema"],
};

const repo = makeRepo();
afterAll(() => repo.cleanup());

const source = (name) => `frontend/src/lib/${name}.ts`;

beforeAll(() => {
  repo.write({
    "frontend/tsconfig.json": {
      compilerOptions: {
        strict: true,
        target: "es2022",
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
      },
      include: ["src"],
    },
    "frontend/src/types/api-generated.ts": SCHEMA,
    "frontend/src/lib/client.ts": CLIENT,
    ...Object.fromEntries(
      Object.entries(HOLDS).map(([name, body]) => [source(name), call(body)]),
    ),
    ...Object.fromEntries(
      Object.entries(DIFFERS).map(([name, [body]]) => [
        source(name),
        call(body),
      ]),
    ),
  });
});

describe("findingsOf", () => {
  let findings;
  beforeAll(() => {
    findings = findingsOf(repo.frontend);
  }, 60_000);

  const problemsOf = (name) =>
    findings
      .filter((finding) => finding.file === `lib/${name}.ts`)
      .flatMap((finding) => finding.problems);

  it.each(Object.keys(HOLDS))("passes %s", (name) => {
    expect(problemsOf(name)).toEqual([]);
  });

  it.each(Object.entries(DIFFERS))("flags %s", (name, [, problem]) => {
    expect(problemsOf(name).join("\n")).toContain(problem);
  });
});

describe("matchRoutes", () => {
  const routes = new Map(
    ["/a/items", "/a/{id}", "/a/{id}/print"].map((route) => [
      route,
      { get: {} },
    ]),
  );

  it.each([
    ["/a/items", ["/a/items"]],
    ["/a/{}", ["/a/{id}"]],
    ["/a/{}{}", ["/a/{id}"]],
    ["/a/other?x=1", ["/a/{id}"]],
    ["/a/items/{}", []],
  ])("reads %s", (url, matched) => {
    expect(matchRoutes(routes, url, "get")).toEqual(matched);
  });
});

describe("the gate", () => {
  const BASELINE = "frontend/scripts/api-response-types-baseline.json";
  const run = (...args) =>
    runGate(repo, "check-api-response-types.mjs", { args });
  const listed = () =>
    Object.keys(
      JSON.parse(readFileSync(join(repo.root, BASELINE), "utf8")).calls,
    );

  beforeAll(() => {
    symlinkSync(
      resolve(import.meta.dirname, "../node_modules"),
      join(repo.frontend, "node_modules"),
    );
  });

  it("fails on a planted wrong type and never lists a new one", () => {
    expect(run("--write-baseline").status).toBe(0);
    const before = listed();
    expect(before).toHaveLength(Object.keys(DIFFERS).length);
    expect(run("--baseline").status).toBe(0);

    repo.write({
      [source("schema")]: call(
        "await api.get<{ id: number }>(`/things/${id}`);",
      ),
    });
    const planted = run("--baseline");
    expect(planted.status).toBe(1);
    expect(planted.stderr).toContain("src/lib/schema.ts");
    expect(planted.stderr).toContain("answer.id: declared number");

    repo.write({ [source("untyped")]: call(HOLDS.schema) });
    expect(run("--write-baseline").status).toBe(0);
    expect(listed()).toEqual(
      before.filter((key) => !key.startsWith("lib/untyped.ts")),
    );
    expect(run("--baseline").status).toBe(1);
  }, 120_000);
});
