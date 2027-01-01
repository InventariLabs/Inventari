/**
 * The warehouse phone: Chromium, CPU slowed 4x, slow 4G (1.6 Mbit/s, 150 ms
 * RTT), 360x800 touch, cold cache. Shared by measure-phone-budget.mjs and
 * measure-scale-screens.mjs, so their numbers compare.
 *
 * `serve` serves `dist/` with gzip and proxies `/api`: `vite preview` sends
 * scripts uncompressed, about three times the real download.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { availableParallelism, loadavg } from "node:os";
import { extname, join } from "node:path";
import { createGzip } from "node:zlib";

export const CPU_SLOWDOWN = 4;
export const SLOW_4G = {
  offline: false,
  latency: 150,
  downloadThroughput: (1.6 * 1024 * 1024) / 8,
  uploadThroughput: (750 * 1024) / 8,
};

/** The browser context options of the phone. */
export const PHONE_CONTEXT = {
  viewport: { width: 360, height: 800 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: "en-US",
};

/**
 * A first run of at most 75% of the budget settles it: budgets are already 1.5x
 * the median. Nearer or over, the median of three tells a slow host from a
 * slower screen.
 */
export const ONE_RUN_MARGIN = 0.75;

export function oneRunSettles(limitMs, firstMs) {
  return firstMs <= limitMs * ONE_RUN_MARGIN;
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};
const COMPRESSIBLE = new Set([".html", ".js", ".css", ".json", ".svg"]);

const isFile = (path) => existsSync(path) && statSync(path).isFile();

/**
 * What production hands to the backend. Under `/public/` a page and the call it
 * makes can share an address, and only a navigation asks for a page.
 */
const forTheBackend = (path, accept = "") =>
  path.startsWith("/api") ||
  path.startsWith("/uploads") ||
  (path.startsWith("/public/") && !accept.includes("text/html"));

/**
 * Serve `dist` on a free local port, proxying the backend's addresses to `api`.
 * `dist` is a directory, or picks one for each request.
 */
export function serve(dist, api) {
  const upstreamUrl = new URL(api);
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (forTheBackend(url.pathname, req.headers.accept)) {
      const upstream = httpRequest(
        {
          host: upstreamUrl.hostname,
          port: upstreamUrl.port,
          method: req.method,
          path: req.url,
          headers: { ...req.headers, host: upstreamUrl.host },
        },
        (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(res);
        },
      );
      upstream.on("error", () => res.writeHead(502).end());
      req.pipe(upstream);
      return;
    }
    const root = typeof dist === "function" ? dist(req) : dist;
    let file = join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root) || !isFile(file)) {
      // Only a path with no extension is a route; a missing asset stays a 404.
      if (extname(url.pathname)) return void res.writeHead(404).end();
      file = join(root, "index.html");
    }
    const ext = extname(file);
    const headers = { "content-type": TYPES[ext] ?? "application/octet-stream" };
    if (COMPRESSIBLE.has(ext) && /gzip/.test(req.headers["accept-encoding"] ?? "")) {
      res.writeHead(200, { ...headers, "content-encoding": "gzip" });
      createReadStream(file).pipe(createGzip()).pipe(res);
    } else {
      res.writeHead(200, headers);
      createReadStream(file).pipe(res);
    }
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

/**
 * Sign in; returns the refresh cookie for `origin` and the access token.
 *
 * The screens need the warehouse profile (equipment_wms). A fresh database gets
 * the warehouse onboarding setup; if that answers 409, the organization is
 * onboarded on another profile and is switched.
 */
export async function login({ api, origin, email, password }) {
  const response = await fetch(`${api}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: email, password }),
  });
  if (!response.ok) {
    throw new Error(`login failed: ${response.status} ${await response.text()}`);
  }
  const { access_token: token } = await response.clone().json();
  const setup = await fetch(`${api}/api/v1/onboarding/setup`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ profile_id: "equipment_wms" }),
  });
  if (setup.status === 409) {
    await switchToWarehouse({ api, token });
  } else if (!setup.ok) {
    throw new Error(`onboarding failed: ${setup.status} ${await setup.text()}`);
  }
  const cookie = response.headers
    .getSetCookie()
    .map((c) => c.match(/^refresh_token=([^;]+)/))
    .find(Boolean);
  if (!cookie) throw new Error("login set no refresh_token cookie");
  return {
    token,
    cookie: { name: "refresh_token", value: cookie[1], url: origin, httpOnly: true, sameSite: "Lax" },
  };
}

/**
 * Put an already-onboarded organization on the warehouse profile, only if it is
 * not already, by the route Settings uses so modules and seed follow.
 */
async function switchToWarehouse({ api, token }) {
  const headers = { authorization: `Bearer ${token}` };
  const organization = await fetch(`${api}/api/v1/organizations/my`, { headers });
  if (!organization.ok) {
    throw new Error(
      `organization read failed: ${organization.status} ${await organization.text()}`,
    );
  }
  const { active_profile_id: activeProfile } = await organization.json();
  if (activeProfile === "equipment_wms") return;
  const switched = await fetch(`${api}/api/v1/onboarding/switch-profile`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ profile_id: "equipment_wms", dry_run: false }),
  });
  if (!switched.ok) {
    throw new Error(`profile switch failed: ${switched.status} ${await switched.text()}`);
  }
}

/**
 * The fragment of a customer's order link on the stack at `api`, creating module,
 * customer and link if missing; a working link is reused. The fragment is the
 * token and is never sent to the server.
 */
export async function orderLinkFragment({ api, token }) {
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const call = async (method, path, body) => {
    const response = await fetch(`${api}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`${method} ${path} failed: ${response.status} ${await response.text()}`);
    }
    return response.json();
  };
  for (const name of ["partners", "sales", "order_link"]) {
    await call("POST", "/api/v1/modules/toggle", { module_name: name, enabled: true });
  }
  const name = "Phone budget customer";
  const found = await call("GET", `/api/v1/partners?search=${encodeURIComponent(name)}`);
  const partner =
    found.items.find((one) => one.name === name) ??
    (await call("POST", "/api/v1/partners", { name, type: "customer" }));
  const address = `/api/v1/order-link/partners/${partner.id}/link`;
  const { link } = await call("GET", address);
  const { url } =
    link?.state === "active"
      ? await call("POST", `${address}/copy`)
      : await call("POST", address, { send: false });
  return new URL(url).hash;
}

/** Put `page` on the phone: no cache, slow 4G, the CPU slowed. */
export async function throttle(context, page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.emulateNetworkConditions", SLOW_4G);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });
  return cdp;
}

/**
 * Gzip script bytes `page` loads: call before navigating, then call the result
 * once the network is idle. A size lost to a closed page counts nothing and is
 * caught at once, or it ends the run as an unhandled rejection.
 */
export function scriptBytes(page) {
  const sizes = [];
  page.on("requestfinished", (request) => {
    if (request.resourceType() === "script") {
      sizes.push(request.sizes().then((s) => s.responseBodySize, () => 0));
    }
  });
  return async () => (await Promise.all(sizes)).reduce((a, b) => a + b, 0);
}

export const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/**
 * The one-minute load average against the cores; a loaded host stretches every
 * timing.
 */
export function hostLoad([load] = loadavg(), cores = availableParallelism()) {
  return { load, cores, loaded: load >= cores };
}
