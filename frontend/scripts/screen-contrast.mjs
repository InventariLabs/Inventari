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
 * detail, outside the key an exception matches.
 */
export function contrastFaults(findings) {
  const byText = new Map();
  for (const {
    element,
    palette,
    text,
    background,
    ratio,
    needed,
  } of findings) {
    const measured = `${palette}: ${text} on ${background} is ${ratio}:1, needs ${needed}`;
    byText.set(element, [...(byText.get(element) ?? []), measured]);
  }
  return [...byText].map(([element, measured]) => ({
    kind: "contrast",
    elements: [element],
    detail: measured.join("; "),
  }));
}

/** Runs in the page: axe in each palette, whose variables go back afterwards. */
async function runAxe(palettes) {
  const root = document.documentElement;
  const own = root.getAttribute("style");
  // A colour still on its way to the next palette would be measured as final.
  const still = document.createElement("style");
  still.textContent = "*, *::before, *::after { transition: none !important }";
  document.head.append(still);
  const nameOf = (element) => {
    const text = element.textContent.replace(/\d+/g, "#").trim();
    return `${element.localName} "${text.slice(0, 60)}"`;
  };
  // A row's `::after` is its transparent touch area, not a background.
  window.axe.configure({
    checks: [{ id: "color-contrast", options: { ignorePseudo: true } }],
  });
  const findings = [];
  let undecided = 0;
  try {
    for (const [palette, variables] of palettes) {
      for (const [name, value] of Object.entries(variables)) {
        root.style.setProperty(name, value);
      }
      const { violations, incomplete } = await window.axe.run(document, {
        runOnly: { type: "rule", values: ["color-contrast"] },
        resultTypes: ["violations", "incomplete"],
        elementRef: true,
      });
      undecided += incomplete.flatMap((rule) => rule.nodes).length;
      for (const node of violations.flatMap((rule) => rule.nodes)) {
        const { data } = node.any[0];
        findings.push({
          element: nameOf(node.element),
          palette,
          text: data.fgColor,
          background: data.bgColor,
          ratio: data.contrastRatio,
          needed: data.expectedContrastRatio,
        });
      }
    }
  } finally {
    still.remove();
    if (own === null) root.removeAttribute("style");
    else root.setAttribute("style", own);
  }
  return { findings, undecided };
}

/** The contrast faults on screen, and how often axe could not decide. */
export async function measureContrast(page, palettes) {
  if (!(await page.evaluate(() => "axe" in window))) await page.evaluate(AXE);
  const { findings, undecided } = await page.evaluate(runAxe, palettes);
  return { faults: contrastFaults(findings), undecided };
}
