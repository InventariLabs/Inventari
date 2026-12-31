/**
 * How the screen layout check and the screen comparison get to a screen: the
 * sign-in and records on the stack, the pages that visit, and the opening of
 * each screen and window of `screen-layout-screens.mjs`.
 */
import { login, orderLinkFragment } from "./phone-profile.mjs";
import {
  faultKey,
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
import { lightPalettes } from "./screen-contrast.mjs";
import { visitWithRetry } from "./screen-layout-retry.mjs";

export const API = process.env.LAYOUT_API ?? "http://127.0.0.1:8000";
const EMAIL = "qa-one@example.com";
const PASSWORD = "QaFixture123";
const PAGES = Number(process.env.LAYOUT_PAGES ?? 5);

const signIn = (origin) =>
  login({ api: API, origin, email: EMAIL, password: PASSWORD });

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
 * Put the stack's QA organization in order: every module on and the records
 * there. Returns what the visits need: the records' ids, the light palettes
 * and the fragment of a customer's order link.
 */
export async function prepare(origin) {
  const { token } = await signIn(origin);
  const call = caller(token);
  await switchEveryModuleOn(call);
  const ids = await seed(call);
  const palettes = lightPalettes((await call("GET", "/api/v1/profiles")).items);
  const orderHash = await orderLinkFragment({ api: API, token });
  return { ids, palettes, orderHash };
}

/** What there is to visit, signed in and signed out. */
export function screenJobs(orderHash) {
  return {
    signedIn: [
      ...SCREENS.map((path) => ({ screen: path, path })),
      ...DIALOGS.map((dialog) => ({
        screen: `${dialog.path} + ${dialog.button}`,
        path: dialog.path,
        press: dialog.press ?? [dialog.button],
        phonePress:
          dialog.phonePress ?? (dialog.phoneButton && [dialog.phoneButton]),
      })),
    ],
    signedOut: [
      ...SIGNED_OUT.map((path) => ({ screen: path, path, signedOut: true })),
      {
        screen: "/public/order",
        path: `/public/order${orderHash}`,
        signedOut: true,
      },
    ],
  };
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
export async function settle(page, pending) {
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

export const setLanguage = (page, language) =>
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
export async function measure(page, pending, screen, width, languages) {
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
export const formIsOpen = async (page, fieldsBefore) =>
  (await page
    .locator('[role="dialog"], [role="alertdialog"]')
    .filter({ visible: true })
    .count()) > 0 || (await countFields(page)) > fieldsBefore;

/**
 * Take one step: click the button of this English name, via the page's overflow
 * menu when it is not on screen, click the element a function finds, or choose
 * `option` in the native select named `select`.
 */
async function click(page, step) {
  if (step.select !== undefined) {
    await page
      .getByRole("combobox", { name: step.select })
      .filter({ visible: true })
      .first()
      .selectOption(step.option, { timeout: 5_000 });
    return;
  }
  if (typeof step === "function") {
    await step(page)
      .filter({ visible: true })
      .first()
      .click({ timeout: 5_000 });
    return;
  }
  const visible = (role, options) =>
    page.getByRole(role, options).filter({ visible: true }).first();
  const button = visible("button", { name: step, exact: true });
  if ((await button.count()) > 0) {
    await button.click({ timeout: 5_000 });
    return;
  }
  await visible("button", { name: "More actions" }).click({ timeout: 5_000 });
  const entry = page
    .getByRole("menuitem", { name: step, exact: true })
    .or(page.getByRole("button", { name: step, exact: true }))
    .filter({ visible: true })
    .first();
  await entry.click({ timeout: 5_000 });
}

/** Click each step in turn and wait for the form the last one opens. */
export async function openForm(page, pending, steps) {
  for (const step of steps.slice(0, -1)) {
    await click(page, step);
    await settle(page, pending);
  }
  const before = await countFields(page);
  const last = steps.at(-1);
  await click(page, last);
  const deadline = Date.now() + 5_000;
  while ((await countFields(page)) <= before) {
    if (Date.now() > deadline) throw new Error(`"${last}" opened no form`);
    await page.waitForTimeout(50);
  }
}

export const resize = ({ page, device }, width) =>
  page.setViewportSize({ width, height: device.height });

/**
 * Go to the job's screen at the device's first width and open its window.
 * Returns the steps that opened it and the fields the screen had without it.
 */
export async function openScreen(worker, job) {
  const { page, pending, origin, ids, device } = worker;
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
  const steps = (device.isMobile && job.phonePress) || job.press;
  if (steps) {
    await openForm(page, pending, steps);
    await settle(page, pending);
  }
  return { steps, fieldsBefore };
}

/**
 * The pages of one device, signed in unless `signedOut`, each in `shared`'s
 * build. `beforePages` runs on the new context.
 */
export async function openWorkers(
  browser,
  shared,
  device,
  signedOut,
  beforePages,
) {
  const { origin } = shared;
  const { height, widths, ...touch } = device;
  const context = await browser.newContext({
    ...touch,
    viewport: { width: widths[0], height },
    locale: "en-US",
    reducedMotion: "reduce",
  });
  await beforePages?.(context);
  if (!signedOut) {
    const { cookie } = await signIn(origin);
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

/** Run `run` on every job, one at a time per worker. */
export async function sweep(workers, jobs, run) {
  const queue = [...jobs];
  await Promise.all(
    workers.map(async (worker) => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        await run(worker, job);
      }
    }),
  );
}
