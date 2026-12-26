#!/usr/bin/env node
/**
 * Core screens measured on a warehouse phone: cold in Chromium, CPU slowed 4x,
 * slow 4G (1.6 Mbit/s, 150 ms RTT, Lighthouse's "Slow 4G"). The profile is
 * phone-profile.mjs, shared with the warehouse-scale measurement.
 *
 *   loadMs — navigation until the heading (`receive`: the dialog), median of
 *            several runs.
 *   wireKiB — gzip script bytes until network idle. Information only, as it
 *            moves with the data; the budgeted `budget.jsKiB` comes from dist/.
 *
 *   npm run build                       # the production bundle
 *   PHONE_BUDGET_API=http://127.0.0.1:8000 npm run perf:phone
 *   npm run perf:phone -- --record      # also rewrite `measured` in the file
 *                                       # and set every size limit from dist/
 *
 * `make raise-phone-budget` builds and records: the one way to raise a size
 * limit.
 *
 * Budgets are in phone-budget.json. Bytes are enforced by
 * check-bundle-budget.mjs; load time here, as the last step of
 * `make check-frontend` (`make perf-phone` alone), against the running stack.
 * Time budgets are 1.5x the measurement. A first run well under budget is kept
 * alone, else the median of three (`oneRunSettles`); `--record` always measures
 * three. A screen over budget is measured once more and keeps the better median:
 * on a loaded host compare with `origin/dev` before calling it a regression.
 *
 * It switches the stack to the warehouse profile (onboarding a fresh database).
 * The customer order page is measured signed out, from a link made for the run.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import {
  hostLoad,
  login,
  median,
  oneRunSettles,
  orderLinkFragment,
  PHONE_CONTEXT,
  scriptBytes,
  serve,
  throttle,
} from "./phone-profile.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const budgetFile = join(root, "scripts", "phone-budget.json");
const budget = JSON.parse(readFileSync(budgetFile, "utf8"));

const API = process.env.PHONE_BUDGET_API ?? "http://127.0.0.1:8000";
const EMAIL = process.env.DEV_ADMIN_EMAIL ?? "admin@example.com";
const PASSWORD = process.env.DEV_ADMIN_PASSWORD ?? "Admin123";
const RUNS = Number(process.env.PHONE_BUDGET_RUNS ?? 3);
const record = process.argv.includes("--record");

/** screen -> where it lives and what shows it is up. */
const SCREENS = {
  login: { path: "/login", signedIn: false },
  launcher: { path: "/", signedIn: true },
  start: { path: "/warehouse/todo", signedIn: true },
  receive: {
    // Receive is one screen of its own since the one-screen redesign; the
    // Start screen's first tile navigates there rather than opening a dialog.
    path: "/warehouse/receive",
    signedIn: true,
  },
  issue: { path: "/warehouse/issue", signedIn: true },
  history: { path: "/warehouse/history", signedIn: true },
  products: { path: "/inventory/items", signedIn: true },
  // A customer's link opens a page with no account; its token is the fragment,
  // made for the run (`orderLinkFragment`).
  order: { path: "/public/order", signedIn: false },
};

async function measureOnce(context, origin, screen) {
  const { path, hash = "", act } = SCREENS[screen];
  const page = await context.newPage();
  await throttle(context, page);

  const wireBytes = scriptBytes(page);

  const trouble = [];
  page.on("pageerror", (error) => trouble.push(`pageerror: ${error.message}`));
  page.on("requestfailed", (r) => trouble.push(`failed: ${r.url()} ${r.failure()?.errorText}`));
  page.on("response", (r) => r.status() >= 400 && trouble.push(`${r.status()}: ${r.url()}`));

  const started = Date.now();
  await page.goto(`${origin}${path}${hash}`, { waitUntil: "commit" });
  await page
    .locator("h1")
    .first()
    .waitFor({ timeout: 60_000 })
    .catch(async (error) => {
      // What the screen showed instead says more than the timeout does.
      const shown = await page.locator("body").innerText().catch(() => "");
      throw new Error(
        `${screen}: no heading after 60 s.\n${error.message}\nbody: ${shown.slice(0, 300)}\n${trouble.join("\n")}`,
      );
    });
  if (act) await act(page);
  const loadMs = Date.now() - started;
  // Scripts still in flight at this point are the ones a reader is waiting on
  // only if they delay the screen; count what had arrived.
  await page.waitForLoadState("networkidle", { timeout: 120_000 }).catch(() => {});
  const wireKiB = (await wireBytes()) / 1024;
  await page.close();
  return { loadMs, wireKiB };
}

// Chromium aborts in-flight requests with ERR_NETWORK_CHANGED when the host's
// network changes (starting a compose stack is enough); measure again.
async function measureWithRetry(context, origin, screen, attempts = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await measureOnce(context, origin, screen);
    } catch (error) {
      if (attempt >= attempts || !/ERR_NETWORK_CHANGED/.test(error.message)) {
        throw error;
      }
    }
  }
}

if (!existsSync(join(dist, "index.html"))) {
  console.error("perf:phone: dist/index.html not found — run `npm run build` first.");
  process.exit(2);
}

const server = await serve(dist, API);
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const results = {};
const retried = new Set();
// The load before and after the run, the higher of the two: a minute's
// average taken only at the end misses a run that was busy at its start.
let host = hostLoad();

try {
  const anonymous = await browser.newContext(PHONE_CONTEXT);
  const signedIn = await browser.newContext(PHONE_CONTEXT);
  const { cookie, token } = await login({ api: API, origin, email: EMAIL, password: PASSWORD });
  await signedIn.addCookies([cookie]);
  SCREENS.order.hash = await orderLinkFragment({ api: API, token });

  for (const screen of Object.keys(SCREENS)) {
    const context = SCREENS[screen].signedIn ? signedIn : anonymous;
    const limit = budget.screens[screen].budget.loadMs;
    const measureScreen = async () => {
      const runs = [];
      for (let i = 0; i < RUNS; i++) {
        runs.push(await measureWithRetry(context, origin, screen));
        // A recording is the baseline's median, and a screen near or over its
        // budget earns the median too; only a screen with headroom stops here.
        if (!record && runs.length === 1 && oneRunSettles(limit, runs[0].loadMs)) {
          break;
        }
      }
      return {
        loadMs: median(runs.map((r) => r.loadMs)),
        wireKiB: Number(median(runs.map((r) => r.wireKiB)).toFixed(1)),
        runs: runs.length,
      };
    };
    results[screen] = await measureScreen();
    if (results[screen].loadMs > limit) {
      // One outlier median on a busy host is not a slower screen; a second
      // one over the budget is what fails the gate.
      retried.add(screen);
      const again = await measureScreen();
      if (again.loadMs < results[screen].loadMs) results[screen] = again;
    }
  }
} finally {
  await browser.close();
  server.close();
}
const after = hostLoad();
if (after.load > host.load) host = after;

let failed = false;
console.log(
  `perf:phone (${budget.profile.device}; ${budget.profile.network}; ` +
    `${record ? `median of ${RUNS}` : `median of ${RUNS}, one run when well under the budget`}; ` +
    `host load ${host.load.toFixed(1)} on ${host.cores} cores${host.loaded ? ", LOADED" : ""}):`,
);
for (const [screen, got] of Object.entries(results)) {
  const limit = budget.screens[screen].budget.loadMs;
  const over = got.loadMs > limit;
  failed ||= over;
  console.log(
    `  ${over ? "OVER" : "ok  "}  ${screen.padEnd(10)} ${String(got.loadMs).padStart(6)} ms ` +
      `(budget ${limit})  ${got.wireKiB.toFixed(1).padStart(6)} KiB js on the wire` +
      (got.runs === 1 ? "  (one run, well under the budget)" : "") +
      (retried.has(screen) ? "  (measured twice, the better median)" : ""),
  );
}

if (record) {
  const date = new Date().toISOString().slice(0, 10);
  for (const [screen, got] of Object.entries(results)) {
    budget.screens[screen].measured = { ...got, date, runs: RUNS };
  }
  writeFileSync(budgetFile, `${JSON.stringify(budget, null, 2)}\n`);
  console.log("perf:phone: measured numbers recorded in scripts/phone-budget.json");
  execFileSync(
    process.execPath,
    [join(root, "scripts", "check-bundle-budget.mjs"), "--write"],
    { stdio: "inherit" },
  );
}

if (failed) {
  console.error("\nperf:phone: a screen loads slower than its budget on the phone profile.");
  if (host.loaded) {
    console.error(
      `perf:phone: the host was loaded (load ${host.load.toFixed(1)} on ${host.cores} cores), ` +
        "which stretches every timing here; run the same gate on origin/dev on this host " +
        "before reading this as a regression of the branch.",
    );
  }
  process.exit(1);
}
