// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it, expect } from "vitest";

/**
 * The interface is set in Red Hat Text, and h1/h2 titles in Red Hat Display.
 *
 * Both faces have a smaller x-height than the face the 10–20 px scale of
 * UI_GUIDELINES §1.2 was drawn with: 0.488 and 0.509 em against 0.536 em,
 * read from the OS/2 table of the shipped files. `font-size-adjust` sets the
 * x-height letters are drawn at, so a size is drawn at its pixels × the
 * adjustment ÷ 0.488. On a phone that is the scale's own x-height; from `md`
 * up letters are drawn a tenth smaller, the 10 px label stays at 11 px, and a
 * headline figure takes a larger value of its own.
 *
 * Red Hat Text draws a space of 233/1000 em, 0.234 em once adjusted from `md`
 * up and 0.258 em on a phone, so the interface takes no word-spacing of its
 * own. Red Hat Display is drawn tight for large sizes, so a title opens its
 * word space a little and takes no negative tracking.
 *
 * What this cannot see is rasterization, which no jsdom does: the rendering
 * evidence is the running app. The measured numbers are properties of these
 * files, so changing the family without measuring again fails here.
 */

const ROOT = process.cwd();
// Comments stripped: a token or rule that is commented out must not answer.
const CSS = readFileSync(resolve(ROOT, "src/index.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

/** The x-height the type scale was drawn for, in em. */
const SCALE_X_HEIGHT = 0.536;
const TEXT_X_HEIGHT = 0.488;
const TEXT_SPACE_EM = 0.233;
/** Below roughly 0.2em a space stops reading as a word break at 14px. */
const LEGIBLE_GAP_EM = 0.2;

function rootBlock(): string {
  const start = CSS.indexOf("\n:root {");
  if (start === -1) throw new Error("No :root block in index.css");
  return CSS.slice(start, CSS.indexOf("\n}", start));
}

function declaration(block: string, name: string): string | undefined {
  return block
    .match(new RegExp(`^\\s*${name}:\\s*([^;]+);`, "m"))?.[1]
    .replace(/\s+/g, " ")
    .trim();
}

/** The letters of a phone, and of a screen from `md` up. */
const WIDTHS = {
  phone: () => rootBlock(),
  desktop: () => {
    const at = CSS.search(
      /@media screen and \(min-width: 768px\) \{\s*:root \{/,
    );
    if (at === -1) throw new Error("No :root block for md and up in index.css");
    return CSS.slice(at, CSS.indexOf("}", at));
  },
};

/** The x-height a variable of :root holds at a width, inherited from the phone's. */
function adjustment(width: keyof typeof WIDTHS, name: string): number {
  return Number(
    declaration(WIDTHS[width](), name) ?? declaration(rootBlock(), name),
  );
}

/** What a size of the scale is drawn at, in pixels. */
const drawn = (px: number, width: keyof typeof WIDTHS, name: string) =>
  px * (adjustment(width, name) / TEXT_X_HEIGHT);

/** The font-size-adjust of the first rule that lists this selector. */
function adjustOf(selector: string): string | undefined {
  return [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors]) =>
      selectors.split(",").some((one) => one.trim() === selector),
    )
    .map(([, , body]) => declaration(body, "font-size-adjust"))
    .find(Boolean);
}

function faces(): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const [, body] of CSS.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const family = body.match(/font-family:\s*"([^"]+)"/)![1];
    const weight = body.match(/font-weight:\s*(\d+)/)![1];
    const file = body.match(/url\("\/fonts\/([^"]+)"\)/)![1];
    expect(existsSync(resolve(ROOT, "public/fonts", file)), file).toBe(true);
    const key = `${family} ${weight}`;
    found.set(
      key,
      (found.get(key) ?? new Set()).add(
        file.replace(/^.*-(latin(-ext)?|cyrillic)\.woff2$/, "$1"),
      ),
    );
  }
  return found;
}

/**
 * An element that renders an h1 or h2: the tag itself, the shared title
 * components (CardTitle is an h2 unless `as` says otherwise; Radix renders a
 * Dialog or AlertDialog title as an h2), or a `Tag` defaulting to one of them.
 */
const TITLE =
  /<(h[12]|CardTitle|DialogTitle|AlertDialogTitle|\w+Primitive\.Title|Tag)\b[^>]*>/g;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "__tests__" ? [] : sources(path);
    return entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx")
      ? [path]
      : [];
  });
}

describe("The interface typeface", () => {
  it("is Red Hat Text, first in the root stack", () => {
    expect(declaration(rootBlock(), "font-family")).toMatch(/^"Red Hat Text"/);
  });

  it("is drawn on a phone at the x-height the type scale was drawn for", () => {
    expect(declaration(rootBlock(), "font-size-adjust")).toBe("var(--letters)");
    for (const name of ["--letters", "--letters-label", "--letters-figure"]) {
      expect(adjustment("phone", name), name).toBeCloseTo(SCALE_X_HEIGHT, 2);
    }
  });

  it("is a tenth smaller from md up, with the figure larger and the label at 11px", () => {
    const smaller =
      adjustment("desktop", "--letters") / adjustment("phone", "--letters");
    expect(smaller).toBeCloseTo(0.9, 1);
    expect(drawn(14, "desktop", "--letters")).toBeCloseTo(14.1, 1);
    expect(drawn(20, "desktop", "--letters-figure")).toBeCloseTo(26.5, 1);
    expect(drawn(10, "desktop", "--letters-label")).toBeGreaterThanOrEqual(11);
  });

  it("gives every size its own letters, so none inherits a figure's", () => {
    for (const step of ["xs", "sm", "base", "lg", "xl"]) {
      expect(adjustOf(`.text-${step}`), step).toBe("var(--letters)");
    }
    expect(adjustOf(".text-\\[10px\\]")).toBe("var(--letters-label)");
    // `:root` outweighs the `text-xl` on the same element.
    expect(adjustOf(":root .stat-figure")).toBe("var(--letters-figure)");
  });

  it("draws a space wide enough to need no word-spacing", () => {
    for (const width of ["phone", "desktop"] as const) {
      expect(
        TEXT_SPACE_EM * (adjustment(width, "--letters") / TEXT_X_HEIGHT),
      ).toBeGreaterThanOrEqual(LEGIBLE_GAP_EM);
    }
    expect(declaration(rootBlock(), "word-spacing")).toBeUndefined();
    expect(declaration(rootBlock(), "letter-spacing")).toBeUndefined();
  });

  it("reaches form controls, whose browser style resets it", () => {
    // The browser styles a control with the `font` shorthand, which resets
    // font-size-adjust to none, and preflight hands back only the family and
    // size: a control's text would read a tenth smaller than the text beside it.
    const rule = [...CSS.matchAll(/\n([^{}\n][^{}]*)\{([^}]*)\}/g)].find(
      ([, , body]) => declaration(body, "font-size-adjust") === "inherit",
    );
    expect(rule, "no rule hands font-size-adjust to controls").toBeDefined();
    const selectors = rule![1].split(",").map((s) => s.trim());
    for (const control of [
      "button",
      "input",
      "optgroup",
      "select",
      "textarea",
      "::file-selector-button",
    ]) {
      expect(selectors).toContain(control);
    }
  });

  it("ships every weight the interface uses, with the licence of each family", () => {
    // font-synthesis is off, so a weight with no face renders as its neighbour.
    const found = faces();
    const expected = [
      ...["400", "500", "600", "700"].map((w) => `Red Hat Text ${w}`),
      ...["500", "600", "700"].map((w) => `Red Hat Display ${w}`),
      ...["400", "500", "600", "700"].map((w) => `Golos Text ${w}`),
    ];
    expect([...found.keys()].sort()).toEqual(expected.sort());
    for (const [key, subsets] of found) {
      const wanted = key.startsWith("Golos Text")
        ? ["cyrillic"]
        : ["latin", "latin-ext"];
      expect([...subsets].sort(), key).toEqual(wanted);
    }
    const shipped = readdirSync(resolve(ROOT, "public/fonts")).filter((f) =>
      f.endsWith(".woff2"),
    );
    expect(shipped).toHaveLength(7 * 2 + 4);
    expect(
      readFileSync(resolve(ROOT, "public/fonts/OFL.txt"), "utf8"),
    ).toContain("Copyright 2024 The Red Hat Project Authors");
    expect(
      readFileSync(resolve(ROOT, "public/fonts/OFL-Golos-Text.txt"), "utf8"),
    ).toContain("Copyright 2019 The Golos Text Project Authors");
  });

  it("sets Cyrillic in Golos Text, which Red Hat has no letters for", () => {
    // Red Hat Text and Display carry no Cyrillic, so the browser walks the stack
    // for each Russian letter: Golos Text comes straight after them, before the
    // platform font, so the words match each other on every device.
    expect(declaration(rootBlock(), "font-family")).toMatch(
      /^"Red Hat Text", "Golos Text", system-ui/,
    );
    const titles = CSS.match(/\n\s*h1,\s*h2\s*\{([^}]*)\}/);
    expect(declaration(titles![1], "font-family")).toMatch(
      /^"Red Hat Display", "Red Hat Text", "Golos Text", system-ui/,
    );
  });

  it("fetches Golos Text only where the page shows Cyrillic", () => {
    // Every other language keeps its fonts as they were: the files load on
    // demand, only for a character inside the declared range.
    const golos = [...CSS.matchAll(/@font-face\s*\{([^}]*)\}/g)]
      .map(([, body]) => body)
      .filter((body) => /font-family:\s*"Golos Text"/.test(body));
    expect(golos).toHaveLength(4);
    for (const body of golos) {
      const range = declaration(body, "unicode-range")!;
      expect(range).toContain("U+0400-045F");
      expect(range).not.toMatch(/U\+0000/);
    }
  });
});

describe("Titles", () => {
  it("set h1 and h2 in Red Hat Display with a slightly wider word space", () => {
    const rule = CSS.match(/\n\s*h1,\s*h2\s*\{([^}]*)\}/);
    expect(rule, "no rule for h1, h2 in index.css").not.toBeNull();
    expect(declaration(rule![1], "font-family")).toMatch(/^"Red Hat Display"/);
    expect(declaration(rule![1], "word-spacing")).toBe("0.06em");
  });

  it("take no negative tracking, because Red Hat Display is drawn tight", () => {
    const tight = sources(resolve(ROOT, "src")).flatMap((file) => {
      const text = readFileSync(file, "utf8");
      // `Tag` is a title only where it defaults to h1 or h2 (CardTitle).
      const tagIsTitle = /\bTag = "h[12]"/.test(text);
      return [...text.matchAll(TITLE)]
        .filter(
          ([element, name]) =>
            /\btracking-tight(?:er)?\b/.test(element) &&
            (name !== "Tag" || tagIsTitle) &&
            !/\bas="h[3-6]"/.test(element),
        )
        .map(
          ([element]) =>
            `${file.slice(ROOT.length + 1)}: ${element.replace(/\s+/g, " ").slice(0, 80)}`,
        );
    });
    expect(tight).toEqual([]);
  });
});
