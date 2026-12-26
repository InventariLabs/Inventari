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
          raw: '<p class="hover:underline group-hover:opacity-100 hoverable:md:opacity-0 touch:py-0">',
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

describe("styles on a touch screen", () => {
  const PHONE_OR_TOUCH = "(max-width: 767.98px), (pointer: coarse)";

  it("gives every field 16px text on a phone and on a tablet", () => {
    const [rule, ...others] = rules((r) =>
      r.selector.includes(
        ':is(input, textarea, select, button[role="combobox"])',
      ),
    );

    expect(others).toEqual([]);
    expect(mediaOf(rule)).toEqual([PHONE_OR_TOUCH]);
    expect(rule.toString()).toContain("font-size: 1rem");
  });

  it("keeps a field's placeholder at the size it was written to fit", () => {
    const hints = rules((r) => r.selector.includes("::placeholder"))
      // Tailwind's reset colours placeholders too.
      .filter((r) => mediaOf(r).length > 0);

    expect(hints.map(mediaOf)).toEqual([[PHONE_OR_TOUCH], [PHONE_OR_TOUCH]]);
    expect(hints[0].toString()).toContain("font-size: 0.875rem");
    expect(hints[1].selector).toContain(".text-xs");
    expect(hints[1].toString()).toContain("font-size: 0.75rem");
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
