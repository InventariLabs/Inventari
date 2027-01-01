/**
 * The contrast rule of the screen layout check: axe's `color-contrast` on the
 * drawn screen, once in every light palette a product profile ships.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const axePath = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const AXE = readFileSync(axePath, "utf8");

/**
 * The palettes as `[id, variables]`. Throws where there is none: a check that
 * measures nothing would pass.
 */
export function lightPalettes(profiles) {
  const palettes = profiles
    .filter((profile) => Object.keys(profile.theme ?? {}).length > 0)
    .map((profile) => [profile.id, profile.theme]);
  if (palettes.length === 0) throw new Error("no profile ships a palette");
  return palettes;
}

/**
 * One fault per text, naming the palettes it fails in. The colours stand in the
 * detail, outside the key an exception matches. A text axe could not judge is
 * its own kind, so an exception for it does not cover a measured failure.
 */
export function contrastFaults(findings) {
  const faults = new Map();
  for (const finding of findings) {
    const { element, palette, undecided } = finding;
    const kind = undecided ? "unmeasured" : "contrast";
    const measured = undecided
      ? `${palette}: axe could not decide (${undecided})`
      : `${palette}: ${finding.text} on ${finding.background} is ${finding.ratio}:1, needs ${finding.needed}`;
    const key = `${kind} ${element}`;
    const fault = faults.get(key) ?? { kind, element, details: new Set() };
    fault.details.add(measured);
    faults.set(key, fault);
  }
  return [...faults.values()].map(({ kind, element, details }) => ({
    kind,
    elements: [element],
    detail: [...details].join("; "),
  }));
}

/**
 * Runs in the page: axe in each palette, on the open form where `inForm` says
 * there is one, since the page beneath it is covered. A text axe cannot decide
 * is measured again in the middle of the window, clear of a bar over the page,
 * and at either side of it, clear of a column that stays put. A text on such a
 * column is measured with its track scrolled back to the start: axe weighs what
 * has scrolled under the column, hidden as it is, and there nothing lies under
 * it. The palette and the scroll go back afterwards.
 */
async function runAxe({ palettes, inForm }) {
  const page = document.documentElement;
  const own = page.getAttribute("style");
  const still = document.createElement("style");
  // A colour still on its way to the next palette would be measured as final.
  // The hairline between two phone rows is no background, but axe weighs a
  // painted pseudo-element by its area and would leave the row undecided.
  still.textContent =
    "*, *::before, *::after { transition: none !important }" +
    ".before\\:h-px::before { display: none !important }";
  document.head.append(still);
  // `configure` replaces a check's options, so the rest is handed back to it.
  // Symbols and single letters are text here, which axe leaves out by default.
  const { options } = window.axe._audit.checks["color-contrast"];
  window.axe.configure({
    checks: [
      {
        id: "color-contrast",
        options: { ...options, ignoreUnicode: false, ignoreLength: true },
      },
    ],
  });
  const nameOf = (element) => {
    const words = element.textContent || element.placeholder || "";
    const text = words.replace(/\d+/g, "#").trim();
    return `${element.localName} "${text.slice(0, 60)}"`;
  };

  /** What axe says of the texts under `root`, by element. */
  const read = async (root) => {
    const readings = new Map();
    for (const [palette, variables] of palettes) {
      for (const [name, value] of Object.entries(variables)) {
        page.style.setProperty(name, value);
      }
      const { violations, incomplete } = await window.axe.run(root, {
        runOnly: { type: "rule", values: ["color-contrast"] },
        resultTypes: ["violations", "incomplete"],
        elementRef: true,
      });
      const add = (node, reading) =>
        readings.set(node.element, [
          ...(readings.get(node.element) ?? []),
          { element: nameOf(node.element), palette, ...reading },
        ]);
      for (const node of violations.flatMap((rule) => rule.nodes)) {
        const { data } = node.any[0];
        add(node, {
          text: data.fgColor,
          background: data.bgColor,
          ratio: data.contrastRatio,
          needed: data.expectedContrastRatio,
        });
      }
      for (const node of incomplete.flatMap((rule) => rule.nodes)) {
        // After an error axe skips every other text of the page.
        const error = node.none.find(({ id }) => id === "error-occurred");
        if (error) throw new Error(`axe failed: ${error.data.message}`);
        add(node, { undecided: node.any[0].data.messageKey });
      }
    }
    return readings;
  };

  const isOpen = (found) => found.some(({ undecided }) => undecided);
  const staysAtTheLeft = (element) => {
    for (let box = element; box; box = box.parentElement) {
      const { position, left } = getComputedStyle(box);
      if (position === "sticky" && left !== "auto") return true;
    }
    return false;
  };
  const readInView = async (element) => {
    const scrolled = [];
    for (let box = element.parentElement; box; box = box.parentElement) {
      scrolled.push([box, box.scrollLeft, box.scrollTop]);
    }
    try {
      let found;
      let place;
      for (const inline of ["center", "end", "start"]) {
        element.scrollIntoView({
          behavior: "instant",
          block: "center",
          inline,
        });
        const { x, y } = element.getBoundingClientRect();
        if (place === `${x} ${y}`) continue;
        place = `${x} ${y}`;
        found = (await read(element)).get(element) ?? [];
        if (!isOpen(found)) break;
      }
      // Only such a text is sure to stay in view: one that scrolled out would
      // be left out by axe and pass unread.
      if (isOpen(found) && staysAtTheLeft(element)) {
        for (const [box] of scrolled) {
          box.scrollTo({ left: 0, behavior: "instant" });
        }
        found = (await read(element)).get(element) ?? [];
      }
      return found;
    } finally {
      for (const [box, left, top] of scrolled) {
        box.scrollTo({ left, top, behavior: "instant" });
      }
    }
  };

  try {
    const form = [
      ...document.querySelectorAll('[role="dialog"], [role="alertdialog"]'),
    ]
      .filter((dialog) => dialog.getBoundingClientRect().width > 0)
      .at(-1);
    const readings = await read((inForm && form) || document);
    for (const [element, found] of readings) {
      if (isOpen(found)) readings.set(element, await readInView(element));
    }
    return [...readings.values()].flat();
  } finally {
    still.remove();
    if (own === null) page.removeAttribute("style");
    else page.setAttribute("style", own);
  }
}

/** The contrast faults on screen, or in its open form where `inForm`. */
export async function measureContrast(page, palettes, { inForm = false } = {}) {
  if (!(await page.evaluate(() => "axe" in window))) await page.evaluate(AXE);
  return contrastFaults(await page.evaluate(runAxe, { palettes, inForm }));
}
