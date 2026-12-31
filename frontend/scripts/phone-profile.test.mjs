// @vitest-environment node
/**
 * The bytes the phone measurement reads off a page are information only, so a
 * size the browser can no longer give must not be what ends the measurement.
 */
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  hostLoad,
  login,
  ONE_RUN_MARGIN,
  oneRunSettles,
  scriptBytes,
  serve,
} from "./phone-profile.mjs";

const script = (sizes) => ({ resourceType: () => "script", sizes });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("scriptBytes", () => {
  const unhandled = [];
  const record = (reason) => unhandled.push(reason);
  afterEach(() => {
    process.off("unhandledRejection", record);
    unhandled.length = 0;
  });

  it("sums the scripts that finished and ignores the rest", async () => {
    const page = new EventEmitter();
    const total = scriptBytes(page);
    page.emit("requestfinished", script(async () => ({ responseBodySize: 1000 })));
    page.emit("requestfinished", { resourceType: () => "image", sizes: async () => ({ responseBodySize: 5 }) });
    page.emit("requestfinished", script(async () => ({ responseBodySize: 24 })));

    expect(await total()).toBe(1024);
  });

  it("does not leave a size read the closing page refused unhandled", async () => {
    // Playwright refuses `request.sizes()` once the page is closed. The read
    // is asked for when the request finishes and summed only after the network
    // goes idle, so a refusal in between had no handler for that long, and
    // Node ended the run on it instead of reporting the screen.
    process.on("unhandledRejection", record);
    const page = new EventEmitter();
    const total = scriptBytes(page);
    page.emit(
      "requestfinished",
      script(() => Promise.reject(new Error("Target page, context or browser has been closed"))),
    );
    page.emit("requestfinished", script(async () => ({ responseBodySize: 24 })));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(unhandled).toEqual([]);
    expect(await total()).toBe(24);
  });
});

describe("login", () => {
  const answer = (body, status = 200, headers = {}) =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
  const signedIn = () =>
    answer({ access_token: "access" }, 200, {
      "set-cookie": "refresh_token=refresh; Path=/; HttpOnly",
    });
  const api = "http://api.test";
  const session = { api, origin: "http://app.test", email: "admin@example.com", password: "Admin123" };

  it("onboards a fresh database by posting the warehouse setup", async () => {
    const calls = [];
    vi.stubGlobal("fetch", async (url, options = {}) => {
      calls.push({ url: String(url), options });
      if (url.endsWith("/auth/login")) return signedIn();
      if (url.endsWith("/onboarding/setup")) return answer({ id: "organization" });
      throw new Error(`unexpected fetch ${url}`);
    });

    await login(session);

    const setup = calls.find((call) => call.url.endsWith("/onboarding/setup"));
    expect(JSON.parse(setup.options.body)).toEqual({ profile_id: "equipment_wms" });
    expect(calls.some((call) => call.url.endsWith("/organizations/my"))).toBe(false);
  });

  it("switches an organization onboarding left on the Home profile", async () => {
    const calls = [];
    vi.stubGlobal("fetch", async (url, options = {}) => {
      calls.push({ url: String(url), options });
      if (url.endsWith("/auth/login")) return signedIn();
      if (url.endsWith("/onboarding/setup")) {
        return answer({ detail: { code: "ONBOARDING_ALREADY_COMPLETED" } }, 409);
      }
      if (url.endsWith("/organizations/my")) {
        return answer({ active_profile_id: "food_home" });
      }
      if (url.endsWith("/onboarding/switch-profile")) return answer({ applied: true });
      throw new Error(`unexpected fetch ${url}`);
    });

    const result = await login(session);

    const switched = calls.find((call) => call.url.endsWith("/onboarding/switch-profile"));
    expect(switched).toBeDefined();
    expect(switched.options.headers.authorization).toBe("Bearer access");
    expect(JSON.parse(switched.options.body)).toEqual({ profile_id: "equipment_wms", dry_run: false });
    expect(result.cookie).toMatchObject({ name: "refresh_token", value: "refresh", url: "http://app.test" });
  });

  it("leaves an organization already on the warehouse profile alone", async () => {
    const calls = [];
    vi.stubGlobal("fetch", async (url, options = {}) => {
      calls.push({ url: String(url), options });
      if (url.endsWith("/auth/login")) return signedIn();
      if (url.endsWith("/onboarding/setup")) return answer({ detail: {} }, 409);
      if (url.endsWith("/organizations/my")) {
        return answer({ active_profile_id: "equipment_wms" });
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    await login(session);

    expect(calls.some((call) => call.url.endsWith("/onboarding/switch-profile"))).toBe(false);
  });
});

describe("hostLoad", () => {
  // A timing read on a host with more runnable work than cores measures the
  // queue for the CPU as much as the screen, so the gate names that state.
  it("calls the host loaded once the one-minute load reaches its cores", () => {
    expect(hostLoad([44.2, 30, 20], 24)).toEqual({ load: 44.2, cores: 24, loaded: true });
    expect(hostLoad([24, 30, 20], 24).loaded).toBe(true);
  });

  it("calls a host with spare cores calm", () => {
    expect(hostLoad([3.5, 60, 60], 24)).toEqual({ load: 3.5, cores: 24, loaded: false });
  });
});

describe("oneRunSettles", () => {
  // The budget gate measures a screen once when that run is well under its
  // budget, and takes the median of three when it is not: a screen at the
  // margin is where a loaded host and a slower screen look alike.
  it("settles a screen comfortably under its budget with one run", () => {
    // the recorded medians sit at 0.55-0.73 of their budgets
    expect(oneRunSettles(8500, 5665)).toBe(true);
    expect(oneRunSettles(11000, 6631)).toBe(true);
  });

  it("settles a first run exactly at the margin and measures one past it again", () => {
    expect(oneRunSettles(10000, 10000 * ONE_RUN_MARGIN)).toBe(true);
    expect(oneRunSettles(10000, 10000 * ONE_RUN_MARGIN + 1)).toBe(false);
  });

  it("measures a screen over its budget again", () => {
    expect(oneRunSettles(8000, 8100)).toBe(false);
  });
});

describe("serve", () => {
  const read = (server, path, accept) =>
    new Promise((resolve, reject) => {
      const { port } = server.address();
      get({ port, path, headers: { accept } }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve(body));
      }).on("error", reject);
    });

  it("hands a public page's call to the backend and a navigation to the app", async () => {
    const dist = mkdtempSync(join(tmpdir(), "serve-"));
    writeFileSync(join(dist, "index.html"), "the app");
    const backend = createServer((_, res) => res.end("the backend"));
    await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));
    const server = await serve(
      dist,
      `http://127.0.0.1:${backend.address().port}`,
    );
    const path = "/public/order-link/page";

    expect(await read(server, path, "application/json, */*")).toBe(
      "the backend",
    );
    expect(await read(server, path, "text/html,*/*")).toBe("the app");

    server.close();
    backend.close();
    rmSync(dist, { recursive: true });
  });
});
