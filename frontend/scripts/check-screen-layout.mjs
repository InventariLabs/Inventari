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
import { serve } from "./phone-profile.mjs";
import { faultKey, judgeFaults, unopenedLine } from "./screen-layout.mjs";
import {
  API,
  formIsOpen,
  measure,
  openForm,
  openScreen,
  openWorkers,
  prepare,
  resize,
  screenJobs,
  setLanguage,
  settle,
  sweep,
} from "./screen-layout-browser.mjs";
import { measureContrast } from "./screen-contrast.mjs";
import { visitWithRetry } from "./screen-layout-retry.mjs";

const scripts = dirname(fileURLToPath(import.meta.url));
const dist = resolve(scripts, "..", "dist");
const exceptionsFile = join(scripts, "screen-layout-exceptions.json");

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

/** One screen, or one dialog of it, at every width of the device. */
async function visit(worker, job) {
  const { page, pending, device, palettes } = worker;
  const { steps, fieldsBefore } = await openScreen(worker, job);
  const faults = new Map();
  const texts = await measureContrast(page, palettes, {
    inForm: Boolean(steps),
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
      if (steps && !(await formIsOpen(page, fieldsBefore))) {
        await setLanguage(page, "en");
        await openForm(page, pending, steps);
      }
    }
    const languages = i === 0 ? LANGUAGES : ["de"];
    const found = await measure(page, pending, job.screen, width, languages);
    found.forEach((detail, key) => faults.set(key, detail));
  }
  return faults;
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
const { ids, palettes, orderHash } = await prepare(origin);

const jobs = screenJobs(orderHash);
const wanted = (job) => !only || job.screen.includes(only);
const signedIn = jobs.signedIn.filter(wanted);
const signedOut = jobs.signedOut.filter(wanted);

const found = new Map();
const broken = [];
const browser = await chromium.launch();
try {
  await Promise.all(
    DEVICES.map(async (device) => {
      for (const [anonymous, list] of [
        [false, signedIn],
        [true, signedOut],
      ]) {
        if (list.length === 0) continue;
        const workers = await openWorkers(
          browser,
          { origin, ids, palettes },
          device,
          anonymous,
        );
        await sweep(workers, list, async (worker, job) => {
          try {
            const faults = await visitWithRetry(worker, job, visit);
            faults.forEach((detail, key) => found.set(key, detail));
          } catch (error) {
            broken.push(unopenedLine(job.screen, device.widths[0], error));
          }
        });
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
const count = signedIn.length + signedOut.length;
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
