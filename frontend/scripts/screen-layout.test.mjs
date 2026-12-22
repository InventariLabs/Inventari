/**
 * What the layout check does with what the browser measured: the key a fault
 * is reported by, and the sorting against the exceptions.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { faultKey, judgeFaults } from "./screen-layout.mjs";
import { visitWithRetry } from "./screen-layout-retry.mjs";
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

  it("fails every finding no exception names", () => {
    expect(judgeFaults(found, []).faults).toEqual([...found.keys()]);
  });

  it("lets an excepted layout through and says when an exception is idle", () => {
    const verdict = judgeFaults(found, [
      { match: "/b @1440", reason: "meant to differ" },
      { match: "nowhere", reason: "stale" },
    ]);
    expect(verdict.faults).toEqual(["/a @1440: row: x", "/c @390: wrapped: z"]);
    expect(verdict.idle.map((entry) => entry.match)).toEqual(["nowhere"]);
  });

  it("refuses an exception with no reason", () => {
    const verdict = judgeFaults(found, [{ match: "/b", reason: " " }]);
    expect(verdict.unreasoned).toHaveLength(1);
    // And it excepts nothing: a reasonless exception is not one.
    expect(verdict.faults).toContain("/b @1440: row: y");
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

describe("visitWithRetry", () => {
  const navigationFailure = () =>
    new Error(
      "page.evaluate: Execution context was destroyed, most likely because of a navigation",
    );

  it("waits for a navigation and retries the whole visit without reloading", async () => {
    const events = [];
    let releaseLoad;
    const load = new Promise((resolve) => {
      releaseLoad = resolve;
    });
    const page = {
      waitForLoadState: async () => {
        events.push("wait");
        await load;
      },
      reload: async () => events.push("reload"),
    };
    let attempts = 0;
    const faults = new Map([["/ @1440: row", "shifted"]]);
    const pending = visitWithRetry({ page }, {}, async () => {
      events.push("visit");
      attempts += 1;
      if (attempts === 1) throw navigationFailure();
      return faults;
    });

    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(events).toEqual(["visit", "wait"]);
    } finally {
      releaseLoad();
    }
    await expect(pending).resolves.toBe(faults);
    expect(attempts).toBe(2);
    expect(events).toEqual(["visit", "wait", "visit"]);
  });

  it("recovers when an ordinary failure is followed by a navigation", async () => {
    const events = [];
    const page = {
      waitForLoadState: async () => events.push("wait"),
      reload: async () => events.push("reload"),
    };
    let attempts = 0;
    const faults = await visitWithRetry({ page }, {}, async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("network changed");
      if (attempts === 2) throw navigationFailure();
      return new Map();
    });

    expect(faults).toEqual(new Map());
    expect(attempts).toBe(3);
    expect(events).toEqual(["reload", "wait"]);
  });

  it("keeps a persistent navigation failure bounded and fatal", async () => {
    const events = [];
    const page = {
      waitForLoadState: async () => events.push("wait"),
      reload: async () => events.push("reload"),
    };
    let attempts = 0;
    const pending = visitWithRetry({ page }, {}, async () => {
      attempts += 1;
      throw navigationFailure();
    });

    await expect(pending).rejects.toThrow("Execution context was destroyed");
    expect(attempts).toBe(3);
    expect(events).toEqual(["wait", "reload", "reload"]);
  });

  it("keeps the existing two attempts for an ordinary browser failure", async () => {
    const events = [];
    const page = {
      waitForLoadState: async () => events.push("wait"),
      reload: async () => events.push("reload"),
    };
    let attempts = 0;
    const pending = visitWithRetry({ page }, {}, async () => {
      attempts += 1;
      throw new Error("browser crashed");
    });

    await expect(pending).rejects.toThrow("browser crashed");
    expect(attempts).toBe(2);
    expect(events).toEqual(["reload", "reload"]);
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
    requests.find((request) => request.method !== "GET" && request.body?.lines)
      ?.body.lines;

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
