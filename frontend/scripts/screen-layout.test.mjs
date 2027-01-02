// @vitest-environment node
/**
 * What the layout check does with what the browser measured: the key a fault
 * is reported by, and the sorting against the exceptions.
 */
import { EventEmitter } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { faultKey, judgeFaults, unopenedLine } from "./screen-layout.mjs";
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

describe("unopenedLine", () => {
  it("keeps the call log, which names what held the browser up", () => {
    const error = new Error(
      "locator.click: Timeout 5000ms exceeded.\nCall log:\n  - element is not stable",
    );

    expect(unopenedLine("/sales", 390, error)).toBe(
      "/sales @390: locator.click: Timeout 5000ms exceeded.\nCall log:\n  - element is not stable",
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
    "/public/rentals": "the agreement, opened from a client's link",
    "/public/rentals/catalogue":
      "what a rental shop lends, opened from the link it gives out",
    "/public/rentals/request":
      "one sent request, opened from its sender's link",
    "/public/example-widgets": "the example module's public page",
    "/public/example-widgets/picture": "the example module's public page",
    "/public/order": "opened from an issued link, by the check itself",
  };
  const shape = (path) => path.replace(/\?.*/, "").replace(/:\w+/g, ":");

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
    // By shape: `:offer` is the screen of `:order` on a record in another state.
    const opened = new Set(SCREENS.map(shape));
    expect(DIALOGS.filter(({ path }) => !opened.has(shape(path)))).toEqual([]);
  });
});

describe("visitWithRetry", () => {
  const job = { screen: "/launcher" };
  let warn;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  /** A page with the events the retry listens to, and `methods` on top. */
  const fakePage = (methods) => {
    const main = { url: () => "chrome-error://chromewebdata/" };
    return Object.assign(new EventEmitter(), {
      mainFrame: () => main,
      ...methods,
    });
  };

  /**
   * A browser that drops the first `drops` loads. As in Chromium, a dropped load
   * is reported first and its error page opens later, interrupting any load
   * started in between.
   */
  const droppingBrowser = (drops) => {
    const events = [];
    let loads = 0;
    let errorPageDue = false;
    const load = async (name) => {
      if (errorPageDue) {
        events.push(`${name} interrupted`);
        throw new Error(
          `page.${name}: interrupted by another navigation to "chrome-error://chromewebdata/"`,
        );
      }
      loads += 1;
      if (loads > drops) {
        events.push(`${name} loaded`);
        return;
      }
      events.push(`${name} dropped`);
      errorPageDue = true;
      setTimeout(() => {
        errorPageDue = false;
        events.push("error page");
        page.emit("framenavigated", page.mainFrame());
      }, 5);
      throw new Error(`page.${name}: net::ERR_NETWORK_CHANGED (load ${loads})`);
    };
    const page = fakePage({
      goto: () => load("goto"),
      reload: () => load("reload"),
      waitForLoadState: async () => events.push("wait"),
    });
    return { page, events };
  };

  it("lets the browser's error page open before the next load", async () => {
    const { page, events } = droppingBrowser(1);

    await visitWithRetry({ page }, job, () => page.goto());

    expect(events).toEqual([
      "goto dropped",
      "error page",
      "wait",
      "reload loaded",
      "goto loaded",
    ]);
    expect(page.listenerCount("framenavigated")).toBe(0);
  });

  it("lets the error page of a dropped reload open too", async () => {
    const { page, events } = droppingBrowser(2);

    await visitWithRetry({ page }, job, () => page.goto());

    expect(events).toEqual([
      "goto dropped",
      "error page",
      "wait",
      "reload dropped",
      "error page",
      "wait",
      "goto loaded",
    ]);
  });

  it("fails with the browser's own error when every load is dropped", async () => {
    const { page, events } = droppingBrowser(Infinity);

    await expect(
      visitWithRetry({ page }, job, () => page.goto()),
    ).rejects.toThrow("net::ERR_NETWORK_CHANGED (load 3)");

    expect(events.filter((event) => event === "goto dropped")).toHaveLength(2);
    const printed = warn.mock.calls.map(([line]) => line);
    expect(printed).toHaveLength(2);
    expect(printed[0]).toContain("/launcher");
    expect(printed[0]).toContain("net::ERR_NETWORK_CHANGED (load 1)");
  });

  it("goes on when a dropped load opens no error page", async () => {
    vi.useFakeTimers();
    try {
      const page = fakePage({
        reload: async () => {},
        waitForLoadState: async () => {},
      });
      let attempts = 0;
      const pending = visitWithRetry({ page }, job, async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("page.goto: net::ERR_ABORTED");
        return "opened";
      });
      await vi.runAllTimersAsync();
      await expect(pending).resolves.toBe("opened");
    } finally {
      vi.useRealTimers();
    }
  });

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
    const page = fakePage({
      waitForLoadState: async () => {
        events.push("wait");
        await load;
      },
      reload: async () => events.push("reload"),
    });
    let attempts = 0;
    const faults = new Map([["/ @1440: row", "shifted"]]);
    const pending = visitWithRetry({ page }, job, async () => {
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
    const page = fakePage({
      waitForLoadState: async () => events.push("wait"),
      reload: async () => events.push("reload"),
    });
    let attempts = 0;
    const faults = await visitWithRetry({ page }, job, async () => {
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
    const page = fakePage({
      waitForLoadState: async () => events.push("wait"),
      reload: async () => events.push("reload"),
    });
    let attempts = 0;
    const pending = visitWithRetry({ page }, job, async () => {
      attempts += 1;
      throw navigationFailure();
    });

    await expect(pending).rejects.toThrow("Execution context was destroyed");
    expect(attempts).toBe(3);
    expect(events).toEqual(["wait", "reload", "reload"]);
  });

  it("keeps the existing two attempts for an ordinary browser failure", async () => {
    const events = [];
    const page = fakePage({
      waitForLoadState: async () => events.push("wait"),
      reload: async () => events.push("reload"),
    });
    let attempts = 0;
    const pending = visitWithRetry({ page }, job, async () => {
      attempts += 1;
      throw new Error("browser crashed");
    });

    await expect(pending).rejects.toThrow("browser crashed");
    expect(attempts).toBe(2);
    expect(events).toEqual(["reload", "reload"]);
  });
});

describe("the records the check seeds", () => {
  /** A stack that keeps what it is given and answers it to the next list. */
  const fakeStack = () => {
    const kept = new Map([
      [
        "/api/v1/partners",
        [
          { id: "customer-1", type: "CUSTOMER" },
          { id: "supplier-1", type: "SUPPLIER" },
        ],
      ],
      ["/api/v1/uoms", [{ id: "uom-kg", symbol: "kg" }]],
    ]);
    const rows = (path) => {
      if (!kept.has(path)) kept.set(path, []);
      return kept.get(path);
    };
    const add = (path, body) => {
      const row = { id: `${path}-${rows(path).length + 1}`, ...body };
      rows(path).push(row);
      return row;
    };
    const requests = [];
    const call = async (method, path, body) => {
      requests.push({ method, path, body });
      const url = new URL(path, "http://stack");
      const [, , , ...parts] = url.pathname.split("/");
      if (method === "GET") {
        const parent = [...kept].find(([, list]) =>
          list.some((row) => url.pathname === `${row.path}/${row.id}`),
        );
        if (parent) {
          return parent[1].find((row) => url.pathname.endsWith(row.id));
        }
        const search = url.searchParams.get("search") ?? "";
        const status = url.searchParams.get("status");
        const partner = url.searchParams.get("partner_id");
        const template =
          url.searchParams.get("product_template_id") ??
          url.searchParams.get("output_template_id");
        if (url.pathname === "/api/v1/rentals/price-rules") {
          return { rules: rows(url.pathname) };
        }
        return rows(url.pathname).filter(
          (row) =>
            (row.name ?? "").includes(search) &&
            (!status || (row.status ?? status) === status) &&
            (!partner || row.partner_id === partner) &&
            (!template ||
              [row.product_template_id, row.output_template_id].includes(
                template,
              )),
        );
      }
      return write(url.pathname, parts, body);
    };
    const write = (path, parts, body) => {
      if (path.endsWith("/complete")) {
        const document = rows("/api/v1/warehouse/documents").find((row) =>
          path.includes(`/${row.id}/`),
        );
        document.status = "COMPLETED";
        for (const line of document.lines) add("/api/v1/stock-lots", line);
        return document;
      }
      if (path.endsWith("/confirm")) return {};
      if (path === "/api/v1/equipment/items/bulk") {
        return { items: [add("/api/v1/equipment/assets", body)] };
      }
      if (path.endsWith("/my/invitation-code")) {
        return add("/api/v1/organizations/my/invitations", body);
      }
      const owner = parts.at(-1);
      if (["entries", "items"].includes(owner) && parts.length > 2) {
        const parent = rows(path.split("/").slice(0, -2).join("/")).find(
          (row) => path.includes(`/${row.id}/`),
        );
        parent[owner].push(body);
        return body;
      }
      return add(path, {
        path,
        template_id: `template-${rows(path).length + 1}`,
        entries: [],
        items: [],
        ...body,
        id: `${owner}-${rows(path).length + 1}`,
      });
    };
    return { call, requests, rows };
  };
  const writes = (requests) =>
    requests.filter((request) => request.method !== "GET");

  it("looks for the confirmed order, not an incoming one the QA fixture seeded", async () => {
    const { call, requests } = fakeStack();
    await seed(call);
    expect(requests).toContainEqual({
      method: "GET",
      path: "/api/v1/sales/orders?status=CONFIRMED",
      body: undefined,
    });
  });

  it("opens a draft receipt with two equal lines, so its sheet shows consolidate", async () => {
    const { call, rows } = fakeStack();
    const ids = await seed(call);
    const { lines, status } = rows("/api/v1/warehouse/documents").find(
      (row) => row.id === ids.document,
    );
    expect(status).toBeUndefined();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual(lines[1]);
  });

  it("finds every record again on the next run and adds none", async () => {
    const { call, requests } = fakeStack();
    const first = await seed(call);
    expect(writes(requests).length).toBeGreaterThan(0);
    requests.length = 0;
    expect(await seed(call)).toEqual(first);
    expect(writes(requests)).toEqual([]);
  });

  it("prices the long model, which the fixture cannot on a fresh stack", async () => {
    const { call, rows } = fakeStack();
    await seed(call);
    expect(rows("/api/v1/rentals/price-rules")).toContainEqual(
      expect.objectContaining({
        model: expect.stringContaining("Akku-Schlagbohrschrauber"),
        day: "40",
        week: "200",
        deposit_amount: "100",
        late_fee: "25",
      }),
    );
  });

  it("gives an id to every address the check opens", async () => {
    const ids = await seed(fakeStack().call);
    const named = SCREENS.flatMap((path) =>
      [...path.matchAll(/:(\w+)/g)].map(([, name]) => name),
    );
    expect(named.filter((name) => !ids[name])).toEqual([]);
  });

  it("opens the long product, and one with nothing optional filled in", async () => {
    const { call, rows } = fakeStack();
    const ids = await seed(call);
    const product = (id) => rows("/api/v1/items").find((row) => row.id === id);
    expect(product(ids.item).name.length).toBeGreaterThan(100);
    expect(product(ids.item).quantity).toBe("123456.125");
    expect(product(ids.emptyItem).category_id).toBeUndefined();
    expect(product(ids.emptyItem).brand).toBeUndefined();
  });
});
