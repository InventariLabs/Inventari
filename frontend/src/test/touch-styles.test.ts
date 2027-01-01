// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss, { type AtRule, type Rule } from "postcss";
import tailwindcss from "tailwindcss";
import loadConfig from "tailwindcss/loadConfig";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * What the built stylesheet tells a phone. jsdom applies no media query, so
 * the rules are read from the compiled CSS.
 */
const HOVER = "(hover: hover) and (pointer: fine)";

let css: postcss.Root;

beforeAll(async () => {
  const file = resolve(process.cwd(), "src/index.css");
  const built = await postcss([
    tailwindcss({
      ...loadConfig(resolve(process.cwd(), "tailwind.config.js")),
      content: [
        {
          raw: '<p class="hover:underline group-hover:opacity-100 hoverable:md:opacity-0 touch:py-0 hit-y bar-controls">',
        },
      ],
    }),
  ]).process(readFileSync(file, "utf8"), { from: file });
  css = built.root;
});

const rules = (matches: (rule: Rule) => boolean): Rule[] => {
  const found: Rule[] = [];
  css.walkRules((rule) => {
    if (matches(rule)) found.push(rule);
  });
  return found;
};

const mediaOf = (rule: Rule): string[] => {
  const media: string[] = [];
  for (
    let up = rule.parent as AtRule | undefined;
    up?.type === "atrule";
    up = up.parent as AtRule | undefined
  )
    media.push(up.params);
  return media;
};

const PHONE = "(max-width: 767.98px)";
const TABLET = "(min-width: 768px) and (pointer: coarse)";

/** The declarations of the rules for `selector`, one record per media query. */
const declared = (selector: string): Record<string, Record<string, string>> => {
  const byMedia: Record<string, Record<string, string>> = {};
  for (const rule of rules((r) => r.selector === selector)) {
    const own = (byMedia[mediaOf(rule).join(" ")] ??= {});
    rule.walkDecls((decl) => {
      own[decl.prop] = decl.value;
    });
  }
  return byMedia;
};

describe("the size of a control", () => {
  it("is one step smaller on a phone, and the touch size is not", () => {
    const root = declared(":root");

    expect(root[""]).toMatchObject({
      "--control": "2.75rem",
      "--control-sm": "2.75rem",
      "--control-lg": "2.5rem",
      "--record-row": "3.5rem",
      "--touch": "2.75rem",
    });
    expect(root[PHONE]).toMatchObject({
      "--control": "2.25rem",
      "--control-sm": "2rem",
      "--control-lg": "2.5rem",
      "--record-row": "3rem",
    });
    expect(root[PHONE]).not.toHaveProperty("--touch");
  });

  it("is large above a phone for a finger alone, not for a mouse", () => {
    expect(declared(":root")[TABLET]).toEqual({ "--control-lg": "3rem" });

    const [floor, ...others] = rules((r) =>
      r.selector.includes('[class~="h-control-lg"]'),
    );
    expect(others).toEqual([]);
    expect(mediaOf(floor)).toEqual(["(pointer: coarse)"]);
    // `:root` in front outranks the `md:` step a field carries.
    expect(floor.selector).toMatch(/^:root\s/);
    expect(floor.selector).toContain('[class~="min-h-control-lg"]');
    expect(floor.toString()).toContain("min-height: var(--control-lg)");
  });

  it("is a step up in a bar at the foot of a sheet, on a phone", () => {
    expect(declared(".bar-controls")).toEqual({
      [PHONE]: { "--control": "var(--control-lg)" },
    });
  });

  it("leaves a finger 4px above and below, on a phone", () => {
    expect(declared(".hit-y")).toEqual({ [PHONE]: { position: "relative" } });
    expect(declared(".hit-y::after")).toEqual({
      [PHONE]: { content: '""', position: "absolute", inset: "-4px 0" },
    });
  });
});

describe("styles on a touch screen", () => {
  const PHONE_OR_TOUCH = "(max-width: 767.98px), (pointer: coarse)";

  it("gives every field 16px text on a phone and on a tablet", () => {
    const [rule, ...others] = rules((r) =>
      r.selector.includes(":is(input, textarea, select)"),
    );

    expect(others).toEqual([]);
    expect(mediaOf(rule)).toEqual([PHONE_OR_TOUCH]);
    expect(rule.toString()).toContain("font-size: 1rem");
  });

  it("leaves the button of a list or a date at its own size on a phone", () => {
    const sized = rules((r) => r.selector.includes('button[role="combobox"]'));

    expect(sized.map(mediaOf)).toEqual([[TABLET]]);
    expect(sized[0].toString()).toContain("font-size: 1rem");
  });

  it("keeps a field's placeholder at the size it was written to fit", () => {
    const hints = rules((r) => r.selector.includes("::placeholder"))
      // Tailwind's reset colours placeholders too.
      .filter((r) => mediaOf(r).length > 0);

    expect(hints.map(mediaOf)).toEqual([
      [PHONE_OR_TOUCH],
      [PHONE_OR_TOUCH],
      [PHONE],
    ]);
    expect(hints[0].toString()).toContain("font-size: 0.875rem");
    expect(hints[1].selector).toContain(".text-xs");
    expect(hints[1].toString()).toContain("font-size: 0.75rem");
    // Level with the icon beside it.
    expect(hints[2].toString()).toContain("transform: translateY(-1px)");
  });

  it.each([".hover\\:underline", ".group-hover\\:opacity-100"])(
    "applies %s only where the pointer hovers",
    (selector) => {
      const [rule] = rules((r) => r.selector.includes(selector));

      expect(mediaOf(rule)).toEqual([HOVER]);
    },
  );

  it("hides a hover-revealed control only where the pointer hovers", () => {
    const [rule] = rules((r) => r.selector.includes(".hoverable\\:md"));

    expect(mediaOf(rule)).toContain(HOVER);
  });

  it("holds each named size as a floor under a finger, whatever the width", () => {
    for (const name of ["control", "control-sm", "touch"]) {
      const height = rules((r) =>
        r.selector.includes(`[class~="min-h-${name}"]`),
      );
      const width = rules((r) => r.selector.includes(`[class~="w-${name}"]`));

      expect(height.map(mediaOf)).toEqual([["(pointer: coarse)"]]);
      expect(width.map(mediaOf)).toEqual([["(pointer: coarse)"]]);
      expect(height[0].toString()).toContain(`min-height: var(--${name})`);
      expect(width[0].toString()).toContain(`min-width: var(--${name})`);
      // A button takes the width only as an icon alone. With a label it would
      // lose the automatic minimum, and a tight row would cut the label.
      const [button, ...others] = width[0].selector.match(/button.*/s) ?? [];
      expect(others).toEqual([]);
      expect(button).toContain(`[class~="h-${name}"]`);
      expect(button?.replace(/\s+/g, " ")).toMatch(/\[aria-label\]:has\( ?>/);
      // `:root` in front outranks the `md:` step for a mouse.
      for (const floor of [...height, ...width])
        expect(floor.selector).toMatch(/^:root\s/);
    }
  });

  it("keeps the touch size for a module that writes it as a number", () => {
    const [height] = rules((r) => r.selector.includes('[class~="min-h-11"]'));
    const [width] = rules((r) => r.selector.includes('[class~="min-w-11"]'));

    expect(height.toString()).toContain("min-height: var(--touch)");
    expect(width.toString()).toContain("min-width: var(--touch)");
  });

  it("holds a table row at the height of the square around its box", () => {
    const [rule, ...others] = rules((r) =>
      r.selector.includes('> label > input[type="checkbox"]'),
    );

    expect(others).toEqual([]);
    expect(mediaOf(rule)).toEqual(["(pointer: coarse)"]);
    expect(rule.selector).toContain(":is(td, th):has(");
    expect(rule.toString()).toContain("height: var(--touch)");
  });

  it("adjusts the room around such a control for a finger alone", () => {
    const [rule] = rules((r) => r.selector.includes(".touch\\:py-0"));

    expect(mediaOf(rule)).toEqual(["(pointer: coarse)"]);
    expect(rule.selector).toMatch(/^:root /);
  });

  it("leaves zooming the page to the reader", () => {
    const html = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
    const viewport = /<meta\s+name="viewport"[^>]*>/.exec(html)?.[0];

    expect(viewport).toBeDefined();
    expect(viewport).not.toMatch(/user-scalable|maximum-scale/);
  });
});
