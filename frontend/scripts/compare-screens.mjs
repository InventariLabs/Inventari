#!/usr/bin/env node
/**
 * Photographs every screen and window the layout check opens, in the frontend
 * of a base commit and in the one of the working tree, and lists those that
 * look different. Both run against the same stack and the same records, at 1440
 * and 390px, in Polish.
 *
 *   make compare-screens BASE=origin/dev
 *   make compare-screens BASE=origin/dev OUT=/tmp/screens ONLY=/sales
 *
 * `OUT` gets the two pictures of each screen that differs and `result.json`
 * with every screen: `same`, `differs` (with the changed `areas` in CSS pixels
 * and the layout `faults` only the working tree has) or `not-opened`. The build
 * of a base commit is kept in `~/.cache/inventari-compare-screens`.
 *
 * Exits 0 when it could compare, differences or not. It is no gate: whether a
 * difference was meant is for a person to say.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { serve } from "./phone-profile.mjs";
import {
  changedAreas,
  decodePng,
  moduleOf,
  moduleRoutes,
  sourcesOf,
  unopenedReport,
  unopenedWindows,
  windowsOf,
} from "./screen-compare.mjs";
import { faultKey, judgeFaults } from "./screen-layout.mjs";
import {
  API,
  measure,
  openScreen,
  openWorkers,
  prepare,
  resize,
  screenJobs,
  setLanguage,
  settle,
  sweep,
} from "./screen-layout-browser.mjs";
import { DIALOGS } from "./screen-layout-screens.mjs";
import { measureContrast } from "./screen-contrast.mjs";
import { visitWithRetry } from "./screen-layout-retry.mjs";

const scripts = dirname(fileURLToPath(import.meta.url));
const frontend = resolve(scripts, "..");
const cache = join(homedir(), ".cache", "inventari-compare-screens");

const DEVICES = [
  { height: 900, widths: [1440] },
  { height: 844, widths: [390], isMobile: true, hasTouch: true },
];
const WIDTHS = DEVICES.flatMap((device) => device.widths);
/** As tall as a picture gets; what a screen holds below that is not compared. */
const TALLEST = 4000;
/**
 * What no waiting settles, hidden in both pictures: a CSS `selector` and why.
 * Its place is still compared.
 */
const LEFT_OUT = [];
const COOKIE = "compare_build";
/** Chromium drawing the same page the same way every time. */
const STEADY = [
  "--disable-partial-raster",
  "--disable-skia-runtime-opts",
  "--disable-gpu",
  "--disable-lcd-antialiasing",
  "--disable-threaded-animation",
  "--disable-threaded-scrolling",
  "--disable-checker-imaging",
  "--disable-image-animation-resync",
  "--run-all-compositor-stages-before-draw",
];

const git = (...args) =>
  execFileSync("git", args, { cwd: frontend, encoding: "utf8" }).trim();

function build(source, outDir) {
  execFileSync(
    join(source, "node_modules", ".bin", "vite"),
    ["build", "--outDir", outDir, "--emptyOutDir", "--logLevel", "error"],
    { cwd: source, stdio: ["ignore", "inherit", "inherit"] },
  );
}

/** The built frontend of `commit`, made once and kept. */
function baseBuild(commit) {
  const kept = join(cache, commit);
  if (existsSync(join(kept, "index.html"))) return kept;
  mkdirSync(cache, { recursive: true });
  const work = mkdtempSync(join(cache, ".build-"));
  try {
    const archive = join(work, "source.tar");
    const root = git("rev-parse", "--show-toplevel");
    execFileSync(
      "git",
      ["archive", `--output=${archive}`, commit, "frontend"],
      { cwd: root },
    );
    execFileSync("tar", ["-xf", archive], { cwd: work });
    const source = join(work, "frontend");
    const lock = (dir) => readFileSync(join(dir, "package-lock.json"), "utf8");
    // The same lock file means the installed packages serve both.
    if (lock(source) === lock(frontend)) {
      symlinkSync(join(frontend, "node_modules"), join(source, "node_modules"));
    } else {
      execFileSync("npm", ["ci", "--no-audit", "--no-fund"], {
        cwd: source,
        stdio: "inherit",
      });
    }
    build(source, join(work, "dist"));
    // Another run may have finished the same commit meanwhile.
    if (!existsSync(kept)) renameSync(join(work, "dist"), kept);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return kept;
}

/** Show whole what the screen scrolls, and wait for its pictures. */
async function unfold(page, pending, device) {
  const width = device.widths[0];
  let height = device.height;
  // Twice: a sheet takes a share of the taller window and may still scroll.
  for (let pass = 0; pass < 2; pass++) {
    const hidden = await page.evaluate(() => {
      for (const image of document.images) image.loading = "eager";
      let most = 0;
      for (const el of document.querySelectorAll("*")) {
        const scrolls =
          el === document.scrollingElement ||
          /auto|scroll/.test(getComputedStyle(el).overflowY);
        if (scrolls) most = Math.max(most, el.scrollHeight - el.clientHeight);
      }
      return most;
    });
    if (hidden <= 0 || height === TALLEST) break;
    height = Math.min(height + hidden, TALLEST);
    await page.setViewportSize({ width, height });
    await settle(page, pending);
  }
  await page.waitForFunction(
    () => [...document.images].every((image) => image.complete),
    undefined,
    { timeout: 10_000 },
  );
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("*")) {
      el.scrollTop = 0;
      el.scrollLeft = 0;
    }
  });
  await settle(page, pending);
}

/** The picture of the screen, once two in a row are the same. */
async function stillPicture(page) {
  const style = LEFT_OUT.map(
    ({ selector }) => `${selector} { visibility: hidden !important; }`,
  ).join("\n");
  const shoot = () =>
    page.screenshot({
      animations: "disabled",
      caret: "hide",
      scale: "css",
      style,
    });
  let last = await shoot();
  for (let attempt = 0; attempt < 10; attempt++) {
    const next = await shoot();
    if (next.equals(last)) return next;
    last = next;
    await page.waitForTimeout(100);
  }
  throw new Error("the picture never held still");
}

/** What a person calls what is on screen: the window's title, or the page's. */
const titleOf = (page) =>
  page.evaluate(() => {
    const window = [
      ...document.querySelectorAll('[role="dialog"], [role="alertdialog"]'),
    ].findLast((el) => el.checkVisibility());
    const title =
      window &&
      (document.getElementById(window.getAttribute("aria-labelledby"))
        ?.textContent ??
        window.getAttribute("aria-label") ??
        window.querySelector("h1, h2, h3")?.textContent);
    const heading = [...document.querySelectorAll("h1, h2")].find((el) =>
      el.checkVisibility(),
    );
    return (title ?? heading?.textContent ?? "").trim();
  });

/** Open the job's screen in the worker's build and photograph it. */
async function photograph(worker, job) {
  const { page, pending, device } = worker;
  const { steps } = await openScreen(worker, job);
  await setLanguage(page, "pl");
  await settle(page, pending);
  const name = await titleOf(page);
  await unfold(page, pending, device);
  return { picture: await stillPicture(page), name, steps };
}

/** The layout check's findings on the screen as it was photographed. */
async function faultsOf(worker, job, { steps }) {
  const { page, pending, device, palettes } = worker;
  const [width] = device.widths;
  await resize(worker, width);
  await settle(page, pending);
  const texts = await measureContrast(page, palettes, {
    inForm: Boolean(steps),
  });
  const faults = await measure(page, pending, job.screen, width, ["pl"]);
  for (const fault of texts) {
    faults.set(faultKey(job.screen, width, fault), fault.detail);
  }
  return faults;
}

const firstLine = (error) => error.message.split("\n")[0];

function areasBetween(before, after) {
  if (before.picture.equals(after.picture)) return [];
  return changedAreas(decodePng(before.picture), decodePng(after.picture));
}

/** Whether a picture one build gave once is what the other gave the other time. */
const drawnByBoth = (first, second) =>
  [
    [first[0], second[1]],
    [second[0], first[1]],
  ].some(([old, now]) => old.shot.picture.equals(now.shot.picture));

/** One screen in both builds; `pair` is a worker of each. */
async function compare(pair, job, exceptions) {
  const take = () =>
    Promise.all(
      pair.map((worker) =>
        visitWithRetry(worker, job, photograph).then(
          (shot) => ({ shot }),
          (error) => ({ error }),
        ),
      ),
    );
  const notOpened = ([before, after]) =>
    [
      before.error && `before: ${firstLine(before.error)}`,
      after.error && `after: ${firstLine(after.error)}`,
    ]
      .filter(Boolean)
      .join("; ");
  let sides = await take();
  let why = notOpened(sides);
  let areas = why ? [] : areasBetween(sides[0].shot, sides[1].shot);
  // Once more: what both builds can be seen to draw is no difference.
  if (areas.length > 0) {
    const first = sides;
    sides = await take();
    why = notOpened(sides);
    areas =
      why || drawnByBoth(first, sides)
        ? []
        : areasBetween(sides[0].shot, sides[1].shot);
  }
  const [before, after] = sides.map((side) => side.shot);
  const name = (after ?? before)?.name ?? "";
  if (why) return { result: "not-opened", why, name, areas, faults: [] };
  if (areas.length === 0) {
    return { result: "same", why, name, areas, faults: [] };
  }
  const [old, found] = await Promise.all(
    pair.map((worker, i) => faultsOf(worker, job, [before, after][i])),
  );
  const fresh = new Map([...found].filter(([key]) => !old.has(key)));
  const { faults } = judgeFaults(fresh, exceptions);
  const pictures = [before.picture, after.picture];
  return { result: "differs", why, name, areas, faults, pictures };
}

const { values } = parseArgs({
  options: {
    base: { type: "string" },
    out: { type: "string" },
    only: { type: "string" },
  },
});
if (!values.base) {
  console.error(
    "compare-screens: name the commit to compare with: BASE=origin/dev",
  );
  process.exit(2);
}

const started = Date.now();
const base = git("rev-parse", "--verify", `${values.base}^{commit}`);
const head = git("rev-parse", "HEAD");
const out = resolve(
  values.out || mkdtempSync(join(tmpdir(), "compare-screens-")),
);
mkdirSync(out, { recursive: true });
for (const file of readdirSync(out)) {
  if (/^(\d{4}-(before|after)\.png|result\.json)$/.test(file)) {
    rmSync(join(out, file));
  }
}

const temporary = mkdtempSync(join(tmpdir(), "compare-screens-build-"));
const results = [];
let server;
let browser;
try {
  const builds = { before: baseBuild(base), after: join(temporary, "dist") };
  build(frontend, builds.after);
  // One address for both, told apart by a cookie: a screen that prints its own
  // address prints the same one.
  server = await serve(
    (request) =>
      request.headers.cookie?.includes(`${COOKIE}=before`)
        ? builds.before
        : builds.after,
    API,
  );
  const origin = `http://127.0.0.1:${server.address().port}`;
  const { ids, palettes, orderHash } = await prepare(origin);
  const jobs = screenJobs(orderHash);
  const wanted = (job) => !values.only || job.screen.includes(values.only);
  const exceptions = JSON.parse(
    readFileSync(join(scripts, "screen-layout-exceptions.json"), "utf8"),
  ).exceptions;

  browser = await chromium.launch({ args: STEADY });
  // Both builds read the same clock, so "2 minutes ago" is the same in both.
  const now = new Date();
  const open = (device, anonymous, side) =>
    openWorkers(
      browser,
      { origin, ids, palettes },
      device,
      anonymous,
      async (context) => {
        await context.clock.setFixedTime(now);
        // What one page remembers, the next of the same build would show:
        // recently used tiles, say, in the order the pages happened to run.
        await context.addInitScript(() => {
          Storage.prototype.setItem = () => {};
        });
        // Words the server writes are cached in the language first asked for,
        // whichever was on while the screen loaded.
        await context.setExtraHTTPHeaders({ "Accept-Language": "pl" });
        await context.addCookies([{ name: COOKIE, value: side, url: origin }]);
      },
    );
  // Every sign-in before the first picture: a list of sessions holds them all.
  const groups = await Promise.all(
    DEVICES.flatMap((device) =>
      [
        [false, jobs.signedIn.filter(wanted)],
        [true, jobs.signedOut.filter(wanted)],
      ]
        .filter(([, list]) => list.length > 0)
        .map(async ([anonymous, list]) => {
          const before = await open(device, anonymous, "before");
          const after = await open(device, anonymous, "after");
          const pairs = before.map((worker, i) => [worker, after[i]]);
          return { device, list, pairs };
        }),
    ),
  );
  await Promise.all(
    groups.map(({ device, list, pairs }) =>
      sweep(pairs, list, async (pair, job) => {
        const [width] = device.widths;
        const found = await compare(pair, job, exceptions);
        results.push({ job, width, ...found });
      }),
    ),
  );
} finally {
  await browser?.close();
  server?.close();
  rmSync(temporary, { recursive: true, force: true });
}

const routes = moduleRoutes(join(frontend, "src"));
const jobsInOrder = results
  .map(({ job }) => job.screen)
  .sort((a, b) => a.localeCompare(b));
results.sort(
  (a, b) =>
    jobsInOrder.indexOf(a.job.screen) - jobsInOrder.indexOf(b.job.screen) ||
    b.width - a.width,
);

let pictured = 0;
const screens = results.map((found) => {
  const { job, width, name, result, why, areas, faults, pictures } = found;
  const files = { before: "", after: "" };
  if (pictures) {
    const number = String(++pictured).padStart(4, "0");
    Object.keys(files).forEach((side, i) => {
      files[side] = `${number}-${side}.png`;
      writeFileSync(join(out, files[side]), pictures[i]);
    });
  }
  const id = job.screen;
  const module = moduleOf(job.path, routes);
  return { id, name, module, width, result, why, ...files, areas, faults };
});
writeFileSync(
  join(out, "result.json"),
  `${JSON.stringify({ base, head, screens }, null, 2)}\n`,
);

const count = (result) => screens.filter((s) => s.result === result).length;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
for (const screen of screens) {
  const at = `${screen.id} @${screen.width}`;
  if (screen.result === "differs") {
    console.log(
      `differs     ${at}: ${plural(screen.areas.length, "area")}, ` +
        `${plural(screen.faults.length, "new fault")}`,
    );
  }
  if (screen.result === "not-opened") {
    console.log(`not opened  ${at}: ${screen.why}`);
  }
}
const unopened = unopenedWindows(
  windowsOf(sourcesOf(join(frontend, "src"))),
  DIALOGS,
);
console.log(
  `\nNo visit opens ${plural(unopened.length, "window")} and panels, ` +
    "so nothing is known about them:",
);
console.log(unopenedReport(unopened).join("\n"));
for (const { selector, why } of LEFT_OUT) {
  console.log(`Left out of the pictures: ${selector} (${why})`);
}
if (git("status", "--porcelain", "--", ".")) {
  console.log(`\nThe working tree has changes that ${head} does not.`);
}
const seconds = Math.round((Date.now() - started) / 1000);
console.log(
  `\ncompare-screens: ${plural(screens.length, "picture pair")} at ` +
    `${WIDTHS.join(" and ")} px against ${base.slice(0, 10)}: ` +
    `${count("differs")} differ, ${count("not-opened")} not opened, ` +
    `${seconds} s. Result in ${out}`,
);
process.exit(screens.length > count("not-opened") ? 0 : 1);
