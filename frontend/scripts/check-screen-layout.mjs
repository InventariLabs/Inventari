#!/usr/bin/env node
/**
 * Controls of one row line up, labels stay on one line, nothing is cut.
 *
 * Judging screens by eye keeps missing a field shifted by a few pixels, so
 * this opens every screen and main form in Chromium at 1440 and 390 px and
 * reads the element boxes (`screen-layout.mjs` holds the rules), in the three
 * maintained languages with the longest labels: Polish, German and French.
 *
 * It serves the built `dist/` against the running stack, as the phone budget
 * does, and signs in to the QA organization of `manage.py qa fixture
 * --variant one`, where it switches every module on:
 *
 *   make check-layout                      # fixture, then this script
 *   npm run check:layout -- --only /sales  # the screens whose address holds it
 *   npm run check:layout -- --write-baseline
 *
 * `screen-layout-baseline.json` freezes what was open when the check was
 * switched on; a fault it does not hold fails. It only shrinks: a paid entry
 * is reported, and `--write-baseline` drops it. A layout that is meant to
 * differ goes to `screen-layout-exceptions.json` as a `match` (part of the
 * reported line) with its `reason`, never to the baseline.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { login, orderLinkFragment, serve } from "./phone-profile.mjs";
import {
  faultKey,
  judgeFaults,
  measureLayout,
  NAME_ATTRIBUTE,
  nameElements,
} from "./screen-layout.mjs";
import {
  DIALOGS,
  SCREENS,
  seed,
  SIGNED_OUT,
} from "./screen-layout-screens.mjs";

const scripts = dirname(fileURLToPath(import.meta.url));
const dist = resolve(scripts, "..", "dist");
const baselineFile = join(scripts, "screen-layout-baseline.json");
const exceptionsFile = join(scripts, "screen-layout-exceptions.json");

const API = process.env.LAYOUT_API ?? "http://127.0.0.1:8000";
const EMAIL = "qa-one@example.com";
const PASSWORD = "QaFixture123";
const PAGES = Number(process.env.LAYOUT_PAGES ?? 5);
const LANGUAGES = ["pl", "de", "fr"];
const WIDTHS = {
  1440: { viewport: { width: 1440, height: 900 } },
  390: {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  },
};

const args = process.argv.slice(2);
const writeBaseline = args.includes("--write-baseline");
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;

/** An authorized call to the stack's API, answering the JSON. */
const caller = (token) => async (method, path, body) => {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(
      `${method} ${path} failed: ${response.status} ${await response.text()}`,
    );
  }
  return response.status === 204 ? {} : response.json();
};

/** Every module the organization can have, whatever one needs first. */
async function switchEveryModuleOn(call) {
  const { items } = await call("GET", "/api/v1/modules/available?limit=200");
  let off = items.filter((m) => !m.is_always_on).map((m) => m.name);
  let refusal;
  while (off.length > 0) {
    const left = [];
    for (const module_name of off) {
      await call("POST", "/api/v1/modules/toggle", {
        module_name,
        enabled: true,
      }).catch((error) => {
        refusal = error;
        left.push(module_name);
      });
    }
    // A module waits for what it requires; a pass that changes nothing is stuck.
    if (left.length === off.length) throw refusal;
    off = left;
  }
}

/**
 * The screen's heading is on the page. A phone hides a desktop-only one, and
 * the sign-in screen heads its form with an `h2` there.
 */
const heading = (page, timeout) =>
  page.locator("h1, h2").filter({ visible: true }).first().waitFor({ timeout });

/** The requests `page` still waits for. */
function watchRequests(page) {
  const pending = new Set();
  page.on("request", (request) => pending.add(request));
  page.on("requestfinished", (request) => pending.delete(request));
  page.on("requestfailed", (request) => pending.delete(request));
  return pending;
}

/** Wait until nothing loads and nothing moves. */
async function settle(page, pending) {
  const deadline = Date.now() + 15_000;
  let before = "";
  while (Date.now() < deadline) {
    await page.waitForTimeout(60);
    if (pending.size > 0) continue;
    const now = await page.evaluate(() => {
      const busy = document.querySelector(
        '[data-testid="app-loading"], .animate-spin, .animate-pulse',
      );
      if (busy || document.fonts.status !== "loaded") return "";
      return JSON.stringify(
        [
          ...document.querySelectorAll(
            "h1, h2, input, select, textarea, button, td, [role=dialog]",
          ),
        ].map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return [x, y, width, height].map(Math.round);
        }),
      );
    });
    if (now !== "" && now === before) return;
    before = now;
  }
  throw new Error("the screen never stopped loading or moving");
}

const setLanguage = (page, language) =>
  page.evaluate(
    (next) => window.inventariI18n.changeLanguage(next).then(() => {}),
    language,
  );

/** Go to `path` inside the running application: no document to load again. */
const navigate = (page, path) =>
  page.evaluate((next) => {
    history.pushState(null, "", next);
    dispatchEvent(new PopStateEvent("popstate"));
  }, path);

/** The faults of what is on screen, in each language, by key. */
async function measure(page, pending, screen, width) {
  const faults = new Map();
  await setLanguage(page, "cimode");
  await settle(page, pending);
  await page.evaluate(nameElements, NAME_ATTRIBUTE);
  for (const language of LANGUAGES) {
    await setLanguage(page, language);
    await settle(page, pending);
    for (const fault of await page.evaluate(measureLayout, NAME_ATTRIBUTE)) {
      const key = faultKey(screen, width, fault);
      if (!faults.has(key)) faults.set(key, `${fault.detail} (${language})`);
    }
  }
  await setLanguage(page, "en");
  return faults;
}

/** What a form would add to the screen. */
const countFields = (page) =>
  page
    .locator('[role="dialog"], [role="alertdialog"], input, select, textarea')
    .filter({ visible: true })
    .count();

/**
 * Press the button named `name`, from the menu a phone folds it into when it
 * is not on the screen, and wait for the form it opens.
 */
async function openForm(page, name) {
  const before = await countFields(page);
  const visible = (role, options) =>
    page.getByRole(role, options).filter({ visible: true }).first();
  const button = visible("button", { name, exact: true });
  if ((await button.count()) > 0) {
    await button.click({ timeout: 5_000 });
  } else {
    await visible("button", { name: "More actions" }).click({ timeout: 5_000 });
    const entry = page
      .getByRole("menuitem", { name, exact: true })
      .or(page.getByRole("button", { name, exact: true }))
      .filter({ visible: true })
      .first();
    await entry.click({ timeout: 5_000 });
  }
  const deadline = Date.now() + 5_000;
  while ((await countFields(page)) <= before) {
    if (Date.now() > deadline) throw new Error(`"${name}" opened no form`);
    await page.waitForTimeout(50);
  }
}

/** One screen, or one dialog of it, on a page where the application runs. */
async function visit(worker, job) {
  const { page, pending, origin, ids, width } = worker;
  const address = job.path.replace(/:(\w+)/g, (_, name) => ids[name]);
  if (job.signedOut) {
    await page.goto(`${origin}${address}`);
  } else {
    // Away first: a screen already open would keep its dialog and its draft.
    await navigate(page, "/settings/about");
    await navigate(page, address);
  }
  await heading(page, 15_000);
  await settle(page, pending);
  if (job.button) await openForm(page, job.button);
  if (job.button) await settle(page, pending);
  return measure(page, pending, job.screen, width);
}

async function openWorker(browser, origin, ids, width, signedOut) {
  const context = await browser.newContext({
    ...WIDTHS[width],
    locale: "en-US",
    reducedMotion: "reduce",
  });
  if (!signedOut) {
    const { cookie } = await login({
      api: API,
      origin,
      email: EMAIL,
      password: PASSWORD,
    });
    await context.addCookies([cookie]);
  }
  // Pages of one context share the session's cookie, which each start
  // replaces: they start one after another and then only move inside the app.
  const pages = [];
  for (let i = 0; i < (signedOut ? 1 : PAGES); i++) {
    const page = await context.newPage();
    const pending = watchRequests(page);
    await page.goto(`${origin}${signedOut ? "/login" : "/launcher"}`);
    await heading(page, 30_000);
    pages.push({ page, pending, origin, ids, width });
  }
  return pages;
}

/** Run the jobs on the workers, and say which could not be opened. */
async function sweep(workers, jobs, found, broken) {
  const queue = [...jobs];
  await Promise.all(
    workers.map(async (worker) => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        let failure;
        // A host network change aborts requests in flight; take it again.
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const faults = await visit(worker, job);
            faults.forEach((detail, key) => found.set(key, detail));
            failure = null;
            break;
          } catch (error) {
            failure = error;
            await worker.page.reload().catch(() => {});
          }
        }
        if (failure) {
          broken.push(
            `${job.screen} @${worker.width}: ${failure.message.split("\n")[0]}`,
          );
        }
      }
    }),
  );
}

if (!existsSync(join(dist, "index.html"))) {
  console.error(
    "check:layout: dist/index.html not found — run `npm run build` first.",
  );
  process.exit(2);
}

const started = Date.now();
const server = await serve(dist, API);
const origin = `http://127.0.0.1:${server.address().port}`;
const { token } = await login({
  api: API,
  origin,
  email: EMAIL,
  password: PASSWORD,
});
const call = caller(token);
await switchEveryModuleOn(call);
const ids = await seed(call);
const orderHash = await orderLinkFragment({ api: API, token });

const jobs = [
  ...SCREENS.map((path) => ({ screen: path, path })),
  ...DIALOGS.map(([path, button]) => ({
    screen: `${path} + ${button}`,
    path,
    button,
  })),
];
const signedOutJobs = [
  ...SIGNED_OUT.map((path) => ({ screen: path, path, signedOut: true })),
  {
    screen: "/public/order",
    path: `/public/order${orderHash}`,
    signedOut: true,
  },
];
const wanted = (job) => !only || job.screen.includes(only);

const found = new Map();
const broken = [];
const browser = await chromium.launch();
try {
  await Promise.all(
    Object.keys(WIDTHS).map(async (width) => {
      for (const [signedOut, list] of [
        [false, jobs.filter(wanted)],
        [true, signedOutJobs.filter(wanted)],
      ]) {
        if (list.length === 0) continue;
        const workers = await openWorker(
          browser,
          origin,
          ids,
          width,
          signedOut,
        );
        await sweep(workers, list, found, broken);
        await workers[0].page.context().close();
      }
    }),
  );
} finally {
  await browser.close();
  server.close();
}

const baseline = existsSync(baselineFile)
  ? JSON.parse(readFileSync(baselineFile, "utf8")).faults
  : [];
const exceptions = JSON.parse(readFileSync(exceptionsFile, "utf8")).exceptions;
const visited = (key) => !only || key.split(" @")[0].includes(only);
const verdict = judgeFaults(found, baseline.filter(visited), exceptions);

const seconds = Math.round((Date.now() - started) / 1000);
const count = jobs.filter(wanted).length + signedOutJobs.filter(wanted).length;
console.log(
  `check:layout: ${count} screens and forms at ${Object.keys(WIDTHS).join(" and ")} px ` +
    `in ${LANGUAGES.join(", ")}: ${seconds} s, ${verdict.kept.length} frozen, ` +
    `${verdict.fresh.length} new.`,
);

if (writeBaseline) {
  if (only || broken.length > 0) {
    console.error(
      "check:layout: a baseline is written from a whole run that opened everything.",
    );
    broken.forEach((line) => console.error(`  ${line}`));
    process.exit(1);
  }
  const faults = [...verdict.kept, ...verdict.fresh].sort();
  writeFileSync(baselineFile, `${JSON.stringify({ faults }, null, 2)}\n`);
  console.log(
    `check:layout: ${faults.length} entries written to the baseline.`,
  );
  process.exit(0);
}

if (verdict.paid.length > 0 && !only) {
  console.log(
    `\n${verdict.paid.length} frozen faults are gone — run --write-baseline to drop them:`,
  );
  verdict.paid.forEach((key) => console.log(`  ${key}`));
}
if (!only) {
  for (const entry of verdict.idle) {
    console.log(`\nAn exception matches nothing, drop it: ${entry.match}`);
  }
}
if (verdict.unreasoned.length > 0) {
  console.error("\nEvery exception needs a `match` and a `reason`:");
  verdict.unreasoned.forEach((e) => console.error(`  ${JSON.stringify(e)}`));
}
if (broken.length > 0) {
  console.error("\nCould not be opened, so nothing is known about them:");
  broken.sort().forEach((line) => console.error(`  ${line}`));
}
if (verdict.fresh.length > 0) {
  console.error("\nLayout faults the baseline does not hold:");
  for (const key of verdict.fresh.sort()) {
    console.error(`  ${key}\n      ${found.get(key)}`);
  }
  console.error(
    "\nLine the controls up, shorten or make room for the label, or — where the " +
      "layout is meant to differ — add it to scripts/screen-layout-exceptions.json.",
  );
}
process.exit(
  verdict.fresh.length + broken.length + verdict.unreasoned.length > 0 ? 1 : 0,
);
