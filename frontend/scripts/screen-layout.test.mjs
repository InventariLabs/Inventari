/**
 * What the layout check does with what the browser measured: the key a fault
 * is frozen by, and the sorting against the baseline and the exceptions.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { faultKey, judgeFaults } from "./screen-layout.mjs";
import {
  DIALOGS,
  SCREENS,
  SIGNED_OUT,
  seed,
} from "./screen-layout-screens.mjs";

const fault = { kind: "row", elements: ['input "a"', 'select "b"'] };

describe("faultKey", () => {
  it("names the screen, the width, the kind and the elements", () => {
    expect(faultKey("/sales", 390, fault)).toBe(
      '/sales @390: row: input "a" | select "b"',
    );
  });
});

describe("judgeFaults", () => {
  const found = new Map([
    ["/a @1440: row: x", "tops differ"],
    ["/b @1440: row: y", "tops differ"],
    ["/c @390: wrapped: z", "two lines"],
  ]);

  it("fails what the baseline does not hold", () => {
    const verdict = judgeFaults(found, ["/a @1440: row: x"], []);
    expect(verdict.fresh).toEqual(["/b @1440: row: y", "/c @390: wrapped: z"]);
    expect(verdict.kept).toEqual(["/a @1440: row: x"]);
  });

  it("reports a frozen fault that is gone, so the baseline only shrinks", () => {
    const verdict = judgeFaults(found, ["/gone @1440: row: q"], []);
    expect(verdict.paid).toEqual(["/gone @1440: row: q"]);
  });

  it("lets an excepted layout through and says when an exception is idle", () => {
    const verdict = judgeFaults(
      found,
      [],
      [
        { match: "/b @1440", reason: "meant to differ" },
        { match: "nowhere", reason: "stale" },
      ],
    );
    expect(verdict.fresh).toEqual(["/a @1440: row: x", "/c @390: wrapped: z"]);
    expect(verdict.idle.map((entry) => entry.match)).toEqual(["nowhere"]);
  });

  it("refuses an exception with no reason", () => {
    const verdict = judgeFaults(found, [], [{ match: "/b", reason: " " }]);
    expect(verdict.unreasoned).toHaveLength(1);
    // And it excepts nothing: a reasonless exception is not one.
    expect(verdict.fresh).toContain("/b @1440: row: y");
  });
});

describe("the screens the check opens", () => {
  // Screens left out on purpose, each with the reason.
  const LEFT_OUT = {
    "/": "redirects to the launcher",
    "/widgets": "the example module's page",
    "/warehouse": "redirects to the documents",
    "/warehouse/profile": "redirects to the configuration",
    "/maker/recipes": "redirects to the recipe catalog",
    "/maker/bom": "redirects to the recipe catalog",
    "/labels/scan/:code": "opens from a printed label's code",
    "/inventory/locations/zone/:zoneId":
      "the location tree, shown by /inventory/locations",
    "/public/attestation/:token": "opens from a campaign's mailed link",
    "/public/example-widgets/:token": "the example module's public page",
    "/public/order": "opened from an issued link, by the check itself",
  };
  const shape = (path) => path.replace(/:\w+/g, ":");

  const routesOf = () => {
    const modules = join(import.meta.dirname, "..", "src", "modules");
    const paths = new Set();
    for (const name of readdirSync(modules)) {
      for (const file of ["module.ts", "public.ts"]) {
        let text;
        try {
          text = readFileSync(join(modules, name, file), "utf8");
        } catch {
          continue;
        }
        for (const [, path] of text.matchAll(/path:\s*"(\/[^"]*)"/g)) {
          paths.add(path);
        }
      }
    }
    return [...paths];
  };

  it("hold every route a module declares, or say why not", () => {
    const opened = new Set(
      [...SCREENS, ...SIGNED_OUT].map((path) => shape(path)),
    );
    const left = new Set(Object.keys(LEFT_OUT).map(shape));
    expect(
      routesOf().filter(
        (path) => !opened.has(shape(path)) && !left.has(shape(path)),
      ),
    ).toEqual([]);
  });

  it("open each form from a screen that is opened", () => {
    const opened = new Set(SCREENS);
    expect(DIALOGS.filter(([path]) => !opened.has(path))).toEqual([]);
  });
});

describe("the draft receipt the check seeds", () => {
  const fakeStack = (draftLines = []) => {
    const requests = [];
    const call = async (method, path, body) => {
      requests.push({ method, path, body });
      if (method === "GET") {
        if (path === "/api/v1/partners") {
          return [
            { id: "customer-1", type: "CUSTOMER" },
            { id: "supplier-1", type: "SUPPLIER" },
          ];
        }
        if (path === "/api/v1/stock-lots") return [{ id: "lot-1" }];
        if (path.startsWith("/api/v1/warehouse/documents/")) {
          return { id: "document-1", lines: draftLines };
        }
        return [];
      }
      if (path === "/api/v1/items") {
        return { id: "item-1", template_id: "template-1" };
      }
      if (path === "/api/v1/warehouse/documents") {
        return { id: "document-1", lines: body.lines };
      }
      return { id: `${path.split("/").pop()}-1`, template_id: "template-1" };
    };
    return { call, requests };
  };
  const writtenLines = (requests) =>
    requests.find(
      (request) =>
        request.method !== "GET" && request.body?.lines,
    )?.body.lines;

  it("looks for the confirmed order, not an incoming one the QA fixture seeded", async () => {
    const { call, requests } = fakeStack();
    await seed(call);
    expect(requests).toContainEqual({
      method: "GET",
      path: "/api/v1/sales/orders?status=CONFIRMED",
      body: undefined,
    });
  });

  it("gives the draft receipt two equal lines, so its sheet shows consolidate", async () => {
    const { call, requests } = fakeStack();
    await seed(call);
    const lines = writtenLines(requests);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual(lines[1]);
    expect(lines[0].product_template_id).toBe("template-1");
  });

  it("rewrites an older draft receipt that had only one line", async () => {
    const { call, requests } = fakeStack([
      {
        item_id: null,
        product_template_id: "template-1",
        name: "QA Product",
        uom_id: "uom-1",
      },
    ]);
    await seed(call);
    const update = requests.find(
      (request) =>
        request.method === "PUT" &&
        request.path === "/api/v1/warehouse/documents/document-1",
    );
    expect(update?.body.lines).toHaveLength(2);
    expect(update?.body.lines[0]).toEqual(update?.body.lines[1]);
  });

  it("leaves a draft receipt that already has equal lines alone", async () => {
    const line = {
      item_id: null,
      product_template_id: "template-1",
      name: "QA Product",
      uom_id: "uom-1",
    };
    const { call, requests } = fakeStack([line, { ...line }]);
    await seed(call);
    expect(requests.some((request) => request.method === "PUT")).toBe(false);
  });
});
