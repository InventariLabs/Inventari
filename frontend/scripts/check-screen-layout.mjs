#!/usr/bin/env node
/**
 * Controls of one row line up, labels stay on one line, nothing is cut, no
 * phone field is small enough for an iPhone to zoom, and no text falls under the
 * minimum contrast in a light palette.
 *
 * Opens every screen and main form in Chromium and reads element boxes (rules in
 * `screen-layout.mjs`): 1440 and 390px in Polish, German and French (the longest
 * labels); 1024, 768 and 320px in German only. Records are long or have nothing
 * optional filled in (`screen-layout-screens.mjs`). Contrast
 * (`screen-contrast.mjs`) is measured at 1440 and 390px, in every light palette
 * and one language: the words do not change a colour. A text axe cannot decide is
 * a fault too, `unmeasured`.
 *
 * Serves the built `dist/` against the running stack and signs in to the QA
 * organization of `manage.py qa fixture --variant one`, switching every module
 * on:
 *
 *   make check-layout                      # fixture, then this script
 *   npm run check:layout -- --only /sales  # the screens whose address holds it
 *
 * Every fault fails; an intended layout goes to
 * `screen-layout-exceptions.json` as a `match` (part of the reported line) with
 * its `reason`.
 */
import { existsSync, readFileSync } from "node:fs";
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
  unopenedLine,
} from "./screen-layout.mjs";
import {
  DIALOGS,
  SCREENS,
  seed,
  SIGNED_OUT,
} from "./screen-layout-screens.mjs";
import { lightPalettes, measureContrast } from "./screen-contrast.mjs";
import { visitWithRetry } from "./screen-layout-retry.mjs";

const scripts = dirname(fileURLToPath(import.meta.url));
const dist = resolve(scripts, "..", "dist");
const exceptionsFile = join(scripts, "screen-layout-exceptions.json");

const API = process.env.LAYOUT_API ?? "http://127.0.0.1:8000";
const EMAIL = "qa-one@example.com";
const PASSWORD = "QaFixture123";
const PAGES = Number(process.env.LAYOUT_PAGES ?? 5);
const LANGUAGES = ["pl", "fr", "de"];
/**
 * One load per device, then narrowed. 1024 and 768px are the first pixel of a
 * wider layout (`lg`, `md`), where it has least room.
 */
const DEVICES = [
  { height: 900, widths: [1440, 1024, 768] },
  { height: 844, widths: [390, 320], isMobile: true, hasTouch: true },
];
const WIDTHS = DEVICES.flatMap((device) => device.widths);

const args = process.argv.slice(2);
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
 * Waits for the heading: a phone hides a desktop-only one, and the sign-in form
 * uses an `h2`.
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

/** The faults of what is on screen, in each of `languages`, by key. */
async function measure(page, pending, screen, width, languages) {
  const read = async (language) => {
    await setLanguage(page, language);
    await settle(page, pending);
    return page.evaluate(measureLayout, NAME_ATTRIBUTE);
  };
  const faults = new Map();
  for (const language of languages) {
    if ((await read(language)).length === 0) continue;
    // Only a fault needs names, and they come from the translation keys. Taken
    // here, they cover what this width or language has just drawn.
    await setLanguage(page, "cimode");
    await settle(page, pending);
    await page.evaluate(nameElements, NAME_ATTRIBUTE);
    for (const fault of await read(language)) {
      const key = faultKey(screen, width, fault);
      if (!faults.has(key)) faults.set(key, `${fault.detail} (${language})`);
    }
  }
  return faults;
}

/** What a form would add to the screen. */
const countFields = (page) =>
  page
    .locator('[role="dialog"], [role="alertdialog"], input, select, textarea')
    .filter({ visible: true })
    .count();

/** A dialog, or, where a form opens in the page, more fields than without it. */
const formIsOpen = async (page, fieldsBefore) =>
  (await page
    .locator('[role="dialog"], [role="alertdialog"]')
    .filter({ visible: true })
    .count()) > 0 || (await countFields(page)) > fieldsBefore;

/**
 * Press the button `name`, via the phone's overflow menu when it is not on
 * screen, and wait for its form.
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

const resize = ({ page, device }, width) =>
  page.setViewportSize({ width, height: device.height });

/** One screen, or one dialog of it, at every width of the device. */
async function visit(worker, job) {
  const { page, pending, origin, ids, device, palettes } = worker;
  const address = job.path.replace(/:(\w+)/g, (_, name) => ids[name]);
  await resize(worker, device.widths[0]);
  if (job.signedOut) {
    await page.goto(`${origin}${address}`);
  } else {
    // Away first: a screen already open would keep its dialog and its draft.
    await navigate(page, "/settings/about");
    await navigate(page, address);
  }
  await heading(page, 15_000);
  // The buttons are found by their English names.
  await setLanguage(page, "en");
  await settle(page, pending);
  const fieldsBefore = await countFields(page);
  const button = (device.isMobile && job.phoneButton) || job.button;
  if (button) await openForm(page, button);
  if (button) await settle(page, pending);
  const faults = new Map();
  const texts = await measureContrast(page, palettes, {
    inForm: Boolean(button),
  });
  for (const fault of texts) {
    const key = faultKey(job.screen, device.widths[0], fault);
    faults.set(key, fault.detail);
  }
  for (const [i, width] of device.widths.entries()) {
    if (i > 0) {
      await resize(worker, width);
      await settle(page, pending);
      // A table that becomes cards takes the form its row had opened with it.
      if (button && !(await formIsOpen(page, fieldsBefore))) {
        await setLanguage(page, "en");
        await openForm(page, button);
      }
    }
    const languages = i === 0 ? LANGUAGES : ["de"];
    const found = await measure(page, pending, job.screen, width, languages);
    found.forEach((detail, key) => faults.set(key, detail));
  }
  return faults;
}

async function openWorker(browser, shared, device, signedOut) {
  const { origin } = shared;
  const { height, widths, ...touch } = device;
  const context = await browser.newContext({
    ...touch,
    viewport: { width: widths[0], height },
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
    const worker = { ...shared, page, pending: watchRequests(page), device };
    const start = signedOut ? "/login" : "/launcher";
    await visitWithRetry(worker, start, async (_, path) => {
      await page.goto(`${origin}${path}`);
      await heading(page, 30_000);
    });
    pages.push(worker);
  }
  return pages;
}

/** Run the jobs on the workers, and say which could not be opened. */
async function sweep(workers, jobs, found, broken) {
  const queue = [...jobs];
  await Promise.all(
    workers.map(async (worker) => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        try {
          const faults = await visitWithRetry(worker, job, visit);
          faults.forEach((detail, key) => found.set(key, detail));
        } catch (error) {
          broken.push(unopenedLine(job.screen, worker.device.widths[0], error));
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
const palettes = lightPalettes((await call("GET", "/api/v1/profiles")).items);
const orderHash = await orderLinkFragment({ api: API, token });

const jobs = [
  ...SCREENS.map((path) => ({ screen: path, path })),
  ...DIALOGS.map(([path, button, phoneButton]) => ({
    screen: `${path} + ${button}`,
    path,
    button,
    phoneButton,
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
    DEVICES.map(async (device) => {
      for (const [signedOut, list] of [
        [false, jobs.filter(wanted)],
        [true, signedOutJobs.filter(wanted)],
      ]) {
        if (list.length === 0) continue;
        const workers = await openWorker(
          browser,
          { origin, ids, palettes },
          device,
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

const exceptions = JSON.parse(readFileSync(exceptionsFile, "utf8")).exceptions;
const verdict = judgeFaults(found, exceptions);

const seconds = Math.round((Date.now() - started) / 1000);
const count = jobs.filter(wanted).length + signedOutJobs.filter(wanted).length;
console.log(
  `check:layout: ${count} screens and forms at ${WIDTHS.join(", ")} px ` +
    `in ${LANGUAGES.join(", ")}: ${seconds} s, ${verdict.faults.length} faults.`,
);
console.log(`Contrast measured in ${palettes.map(([id]) => id).join(", ")}.`);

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
if (verdict.faults.length > 0) {
  console.error("\nLayout faults:");
  for (const key of verdict.faults.sort()) {
    console.error(`  ${key}\n      ${found.get(key)}`);
  }
  console.error(
    "\nLine the controls up, shorten or make room for the label, or — where the " +
      "layout is meant to differ — add it to scripts/screen-layout-exceptions.json. " +
      "A `contrast` fault takes the text token measured on that surface " +
      "(UI_GUIDELINES §1.1). An `unmeasured` text is one axe could not judge: " +
      "uncover it, or measure it by hand and say so in the exception's reason.",
  );
}
process.exit(
  verdict.faults.length + broken.length + verdict.unreasoned.length > 0 ? 1 : 0,
);
