/**
 * The fields of one form row share their top edge.
 *
 * Two controls side by side stand in one row when the vertical ranges of their
 * fields (label, box and note) overlap; when the tops of their boxes differ by
 * more than 2 px, the reader sees a crooked form, typically because a row
 * aligned by its bottoms has a hint or a longer label under one field. The
 * boxes alone would not do: a hint wrapped over three lines pushes the
 * neighbour further than a box is tall. jsdom has no layout, so only a browser
 * can tell.
 *
 * Every dialog and sheet with two or more fields that a spec opens is measured,
 * by the shared `page` fixture (`fixtures/base.ts`) through Playwright's
 * locator handler, so no spec calls anything. An assertion first measures a
 * dialog already open before it starts its own clock; when the dialog appears
 * only while the assertion waits, the check measures it after the assertion
 * has seen it, so a slow measurement cannot time out the assertion. The
 * accessibility scan measures its screens too. Each surface is measured where
 * it stands at 1440 and 390 px, in Polish and in French (the maintained
 * language with the longest labels), and put back as it was.
 *
 * `form-rows.baseline.json` freezes the rows that were crooked when the check
 * was switched on, per surface; a pair it does not hold fails the test that
 * met it. A frozen pair that lines up on a measured surface is reported as a
 * `paid` annotation. The suite writes the file, never a person; see the README.
 */
import type { Page, TestInfo } from "@playwright/test";
import {
  closeSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];
const LANGUAGES = ["pl", "fr"];
const TOLERANCE_PX = 2;

const CONTROLS = [
  `input${[
    "hidden",
    "checkbox",
    "radio",
    "file",
    "range",
    "color",
    "button",
    "submit",
  ]
    .map((type) => `:not([type="${type}"])`)
    .join("")}`,
  "select",
  "textarea",
  '[role="combobox"]',
].join(", ");
const DIALOGS = ':is([role="dialog"], [role="alertdialog"])';
/**
 * A trigger whose picker is open. A picker is a dialog on a phone and a
 * popover on a desktop, so resizing under it closes it: nothing is measured
 * until it is shut.
 */
const OPEN_PICKER =
  '[aria-expanded="true"]:is([role="combobox"], [aria-haspopup="listbox"], [aria-haspopup="dialog"])';
/** Set on a dialog once measured, so the handler fires once for each. */
const MEASURED = "data-form-rows-measured";

const BASELINE_PATH = new URL("../form-rows.baseline.json", import.meta.url);
const WRITE_BASELINE = process.env.FORM_ROWS_WRITE_BASELINE === "1";

export type FormRows = Record<string, string[]>;

interface Control {
  name: string;
  /** Of the box itself. */
  top: number;
  /** Of the box with its label and its note. */
  fieldTop: number;
  fieldBottom: number;
  left: number;
  right: number;
}

interface Surface {
  /** What the topmost dialog calls itself; empty when no dialog is open. */
  dialog: string;
  /** How many hints and errors it draws: one of them is what skews a row. */
  notes: number;
  controls: Control[];
}

/** The visible controls of the topmost open dialog, or of the whole page. */
function readSurface(page: Page): Promise<Surface> {
  return page.evaluate(
    ([controlSelector, dialogSelector]) => {
      const shown = (el: Element) => {
        const box = el.getBoundingClientRect();
        return (
          box.width >= 8 &&
          box.height >= 8 &&
          el.getAttribute("aria-hidden") !== "true" &&
          el.checkVisibility({
            opacityProperty: true,
            visibilityProperty: true,
          })
        );
      };
      // Names must not depend on the records a run happens to hold.
      const stable = (text: string) =>
        text
          .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id")
          .replace(/E2E[\w-]*/g, "E2E")
          .replace(/\d+/g, "#")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 80);
      const textOf = (el: Element | null | undefined) => {
        if (!el) return "";
        const copy = el.cloneNode(true) as Element;
        copy
          .querySelectorAll("input, select, textarea")
          .forEach((child) => child.remove());
        return copy.textContent?.trim() ?? "";
      };
      const labelled = (el: Element) =>
        (el.getAttribute("aria-labelledby") ?? "")
          .split(" ")
          .map((id) => textOf(document.getElementById(id)))
          .join(" ")
          .trim();
      const nameOf = (el: Element) => {
        // React's generated ids say nothing and change with the tree.
        const id = /^[a-z][\w-]*$/i.test(el.id) ? el.id : "";
        const own =
          el.getAttribute("data-testid") ||
          el.getAttribute("name") ||
          id ||
          textOf((el as HTMLInputElement).labels?.[0]) ||
          el.getAttribute("aria-label") ||
          labelled(el) ||
          el.getAttribute("placeholder") ||
          "unnamed";
        const type = el.getAttribute("type");
        const tag = el.tagName.toLowerCase();
        return `${tag}${type ? `[${type}]` : ""} ${stable(own)}`;
      };

      const dialog = [...document.querySelectorAll(dialogSelector)]
        .filter(shown)
        .pop();
      const found = [
        ...(dialog ?? document.body).querySelectorAll(controlSelector),
      ].filter(shown);
      // A single control's own label and notes: those inside the largest
      // ancestor that holds no other control.
      const fieldOf = (el: Element) => {
        let wrapper = el;
        while (
          wrapper.parentElement &&
          wrapper.parentElement.querySelectorAll(controlSelector).length === 1
        ) {
          wrapper = wrapper.parentElement;
        }
        const named = ["aria-labelledby", "aria-describedby"]
          .flatMap((attr) => (el.getAttribute(attr) ?? "").split(" "))
          .map((id) => document.getElementById(id));
        const boxes = [el, ...((el as HTMLInputElement).labels ?? []), ...named]
          .filter((part): part is Element => !!part && wrapper.contains(part))
          .map((part) => part.getBoundingClientRect())
          .filter((box) => box.height > 0);
        return {
          fieldTop: Math.min(...boxes.map((box) => box.top)),
          fieldBottom: Math.max(...boxes.map((box) => box.bottom)),
        };
      };
      return {
        dialog: dialog
          ? stable(
              dialog.getAttribute("aria-label") ||
                labelled(dialog) ||
                textOf(dialog.querySelector("h1, h2, h3")) ||
                dialog.getAttribute("data-testid") ||
                "unnamed",
            )
          : "",
        notes: (dialog ?? document.body).querySelectorAll(
          '[data-field-note], [role="alert"]',
        ).length,
        controls: found
          // A combobox that wraps its own input is one control.
          .filter((el) => !found.some((o) => o !== el && o.contains(el)))
          .map((el) => {
            const { top, left, right } = el.getBoundingClientRect();
            return { name: nameOf(el), top, left, right, ...fieldOf(el) };
          }),
      };
    },
    [CONTROLS, DIALOGS],
  );
}

/** The pairs of controls side by side in one row with different tops. */
function crookedPairs(controls: Control[]): [number, number][] {
  return controls.flatMap((a, i) =>
    controls.flatMap((b, j): [number, number][] =>
      j > i &&
      a.fieldTop < b.fieldBottom - 1 &&
      b.fieldTop < a.fieldBottom - 1 &&
      (a.right <= b.left + 1 || b.right <= a.left + 1) &&
      Math.abs(a.top - b.top) > TOLERANCE_PX
        ? [[i, j]]
        : [],
    ),
  );
}

/**
 * Wait until no animation that ends is running and no control has moved since
 * the last look. Playwright's own polling, so a spec that fakes the page's
 * clock does not stop it.
 */
async function settle(page: Page) {
  await page
    .waitForFunction(
      (selector) => {
        const moving = document
          .getAnimations()
          .some(
            (a) =>
              a.playState === "running" &&
              a.effect?.getComputedTiming().endTime !== Infinity,
          );
        const now = JSON.stringify(
          [...document.querySelectorAll(selector)].map((el) => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return [x, y, width, height];
          }),
        );
        const holder = window as { formRowsLayout?: string };
        const still = !moving && holder.formRowsLayout === now;
        holder.formRowsLayout = now;
        return still;
      },
      CONTROLS,
      { polling: 30, timeout: 600 },
    )
    // A screen that never stops moving is measured as it is.
    .catch(() => {});
}

/** Switch the running application's language; answers the one it had. */
function setLanguage(page: Page, language: string): Promise<string> {
  return page.evaluate(async (next) => {
    const i18n = (
      window as {
        inventariI18n?: {
          language: string;
          changeLanguage(language: string): Promise<unknown>;
        };
      }
    ).inventariI18n;
    if (!i18n) throw new Error("the application exposes no i18n instance");
    const had = i18n.language;
    await i18n.changeLanguage(next);
    return had;
  }, language);
}

/**
 * Measure what is on screen at every width and language. Controls are named
 * from the translation keys (`cimode`), so a name is the same in each.
 */
async function measure(page: Page) {
  const viewport = page.viewportSize();
  // A page set up by hand (the check's own spec) has no application to
  // translate.
  const translated = await page.evaluate(
    () => document.getElementById("root") !== null,
  );
  // Nothing to wait for between one size or language and the next.
  const still = await page.addStyleTag({
    content:
      "*, *::before, *::after { transition: none !important; animation-duration: 0s !important; }",
  });
  const had = translated ? await setLanguage(page, "cimode") : "";
  let dialog = "";
  const offenders = new Set<string>();
  try {
    for (const size of VIEWPORTS) {
      await page.setViewportSize(size);
      if (translated) await setLanguage(page, "cimode");
      await settle(page);
      const keys = await readSurface(page);
      dialog ||= keys.dialog;
      for (const language of translated ? LANGUAGES : ["as-is"]) {
        if (translated) await setLanguage(page, language);
        await settle(page);
        const { controls } = await readSurface(page);
        const names =
          controls.length === keys.controls.length ? keys.controls : controls;
        for (const [i, j] of crookedPairs(controls)) {
          offenders.add(
            `${size.width} ${language}: ${names[i].name} | ${names[j].name}`,
          );
        }
      }
    }
  } finally {
    if (translated) await setLanguage(page, had);
    if (viewport) await page.setViewportSize(viewport);
    await settle(page);
    await still.evaluate((style) => style.parentNode?.removeChild(style));
  }
  return { dialog, offenders: [...offenders] };
}

/** What each page's surfaces showed, until the test's end judges it. */
const measured = new WeakMap<Page, Map<string, Set<string>>>();

function record(page: Page, surface: string, offenders: string[]) {
  const surfaces = measured.get(page) ?? new Map<string, Set<string>>();
  measured.set(page, surfaces);
  const known = surfaces.get(surface) ?? new Set<string>();
  offenders.forEach((offender) => known.add(offender));
  surfaces.set(surface, known);
}

/** Measure a screen a spec has brought up, under the name it gives it. */
export async function measureScreen(page: Page, screen: string) {
  record(page, `screen ${screen}`, (await measure(page)).offenders);
}

/** What the page's surfaces showed so far, crooked pairs by surface. */
export function formRowsOf(page: Page): FormRows {
  return Object.fromEntries(
    [...(measured.get(page) ?? [])].map(([surface, offenders]) => [
      surface,
      [...offenders].sort(),
    ]),
  );
}

/**
 * The dialogs this worker has measured, by name and fields. Many tests open the
 * same one, the code under them does not change during a run, and a test that
 * fails gets a fresh worker for its retry.
 */
const seen = new Set<string>();

/** Set on a dialog a running assertion met; measured once it resolves. */
const DEFERRED = "data-form-rows-deferred";
/** How a watched page measures the dialogs open on it right now. */
const dialogFlushes = new WeakMap<Page, () => Promise<void>>();
/**
 * Watched pages with a dialog assertion in flight. The locator handler must
 * not measure inside the assertion's timeout: a dialog that appears after the
 * assertion started is marked deferred and measured before the next step.
 */
const deferredAssertions = new WeakMap<Page, number>();

/**
 * Measure every dialog or sheet holding two or more fields the first time it
 * stands in the way of an action or an assertion.
 */
export async function watchDialogs(page: Page, testInfo: TestInfo) {
  const measureable = page
    .locator(`body:not(:has(${OPEN_PICKER})) ${DIALOGS}:not([${MEASURED}])`)
    .filter({ has: page.locator(CONTROLS).nth(1), visible: true })
    .first();
  const unmeasured = page
    .locator(
      `body:not(:has(${OPEN_PICKER})) ${DIALOGS}:not([${MEASURED}]):not([${DEFERRED}])`,
    )
    .filter({ has: page.locator(CONTROLS).nth(1), visible: true })
    .first();
  const measureOpen = async () => {
    const begun = Date.now();
    await settle(page);
    const surface = await readSurface(page);
    const signature = JSON.stringify([
      surface.dialog,
      surface.notes,
      surface.controls.map((control) => control.name),
    ]);
    if (!seen.has(signature)) {
      const { dialog, offenders } = await measure(page);
      if (dialog) record(page, `dialog ${dialog}`, offenders);
      seen.add(signature);
    }
    await page.evaluate(
      ([selector, mark, deferred]) =>
        document.querySelectorAll(selector).forEach((el) => {
          el.setAttribute(mark, "");
          el.removeAttribute(deferred);
        }),
      [DIALOGS, MEASURED, DEFERRED],
    );
    // The measuring is not the test's time to pay for.
    testInfo.setTimeout(testInfo.timeout + (Date.now() - begun));
  };
  const flush = async () => {
    while (await measureable.isVisible().catch(() => false)) {
      await measureOpen();
    }
  };
  await page.addLocatorHandler(
    unmeasured,
    async () => {
      if ((deferredAssertions.get(page) ?? 0) > 0) {
        await page.evaluate(
          ([selector, deferred]) =>
            document
              .querySelectorAll(selector)
              .forEach((el) => el.setAttribute(deferred, "")),
          [DIALOGS, DEFERRED],
        );
        return;
      }
      await flush();
    },
    { noWaitAfter: true },
  );
  dialogFlushes.set(page, flush);
}

/**
 * Run an assertion on a watched page without its clock paying for measuring
 * the dialog: a dialog open before it starts is measured first, and one that
 * opens while the assertion waits is deferred to the locator handler and
 * measured here as soon as the assertion has seen it.
 */
export async function withDialogMeasurement<T>(
  page: Page,
  run: () => T | Promise<T>,
): Promise<T> {
  const flush = dialogFlushes.get(page);
  if (!flush) return await run();
  await flush();
  deferredAssertions.set(page, (deferredAssertions.get(page) ?? 0) + 1);
  let result: T;
  try {
    result = await run();
  } finally {
    const remaining = (deferredAssertions.get(page) ?? 1) - 1;
    if (remaining > 0) deferredAssertions.set(page, remaining);
    else deferredAssertions.delete(page);
  }
  await flush();
  return result;
}

/** Crooked pairs the baseline lacks, and frozen ones that now line up. */
export function compareFormRows(found: FormRows, frozen: FormRows) {
  const beyond = (from: FormRows, other: FormRows) =>
    Object.keys(found).flatMap((surface) =>
      (from[surface] ?? [])
        .filter((pair) => !other[surface]?.includes(pair))
        .map((pair) => `${surface} → ${pair}`),
    );
  return { fresh: beyond(found, frozen), paid: beyond(frozen, found) };
}

const readBaseline = (): FormRows =>
  JSON.parse(readFileSync(BASELINE_PATH, "utf8")).surfaces;

/**
 * Add what a test met to the baseline. A surface shows other fields from one
 * spec to the next, so the writer only adds; to drop paid entries, delete the
 * file and write it again from a whole run.
 */
function writeBaseline(found: FormRows) {
  const lock = new URL("./form-rows.baseline.lock", BASELINE_PATH);
  // Workers write one at a time.
  for (;;) {
    try {
      closeSync(openSync(lock, "wx"));
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    let surfaces: FormRows = {};
    try {
      surfaces = readBaseline();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    for (const [surface, pairs] of Object.entries(found)) {
      if (pairs.length === 0) continue;
      surfaces[surface] = [
        ...new Set([...(surfaces[surface] ?? []), ...pairs]),
      ].sort();
    }
    const sorted = Object.fromEntries(
      Object.entries(surfaces).sort(([a], [b]) => a.localeCompare(b)),
    );
    writeFileSync(
      BASELINE_PATH,
      `${JSON.stringify({ surfaces: sorted }, null, 2)}\n`,
    );
  } finally {
    rmSync(lock, { force: true });
  }
}

/** Fail the test that met a crooked row the baseline does not hold. */
export async function judgeFormRows(page: Page, testInfo: TestInfo) {
  const found = formRowsOf(page);
  if (Object.keys(found).length === 0) return;
  if (WRITE_BASELINE) {
    writeBaseline(found);
    return;
  }
  const { fresh, paid } = compareFormRows(found, readBaseline());
  for (const description of paid) {
    testInfo.annotations.push({ type: "paid", description });
  }
  if (fresh.length > 0) {
    await testInfo.attach("form-rows.json", {
      contentType: "application/json",
      body: JSON.stringify(found, null, 2),
    });
    throw new Error(
      `Fields of one form row do not share their top edge:\n  ${fresh.join("\n  ")}\n` +
        "Line them up (the `field-row` class does it for a row with a hint or an error).",
    );
  }
}
