// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A dialog's scroll layer sits between a fixed header and footer. A classic
 * scrollbar takes its width out of the body only, so fields end a scrollbar
 * width left of the footer's buttons. `overflow-y: overlay` did not fix that
 * in Chromium — it computes to `auto` and still takes the width, while
 * `CSS.supports("overflow-y", "overlay")` is true so the fallback never ran.
 * The fix is `scrollbar-gutter: stable` on the scroll layer, mirrored on the
 * dialog's fixed rows, so all three keep one content edge whether the
 * scrollbar is shown or not.
 */

const CSS = readFileSync(
  resolve(process.cwd(), "src/index.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

const rules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
  ([, selector, body]) => ({ selector: selector.trim(), body }),
);

const hasDeclaration = (body: string, name: string, value: string) =>
  new RegExp(`(?:^|;|\\s)${name}\\s*:\\s*${value}\\s*(?:;|$)`, "m").test(body);

describe("Dialog scroll gutter keeps footer and fields on one edge", () => {
  it("does not rely on the non-working overlay scrollbar", () => {
    expect(CSS).not.toMatch(/overflow-y\s*:\s*overlay/);
  });

  it("reserves the scrollbar gutter on every dialog scroll layer", () => {
    const scrollRules = rules.filter(
      (rule) =>
        rule.selector.includes('[role="dialog"]') &&
        rule.selector.includes('[class*="overflow-y-auto"]'),
    );
    expect(scrollRules.length).toBeGreaterThan(0);
    expect(
      scrollRules.some((rule) =>
        hasDeclaration(rule.body, "scrollbar-gutter", "stable"),
      ),
    ).toBe(true);
    for (const rule of scrollRules) {
      expect(rule.body).not.toMatch(/scrollbar-width\s*:\s*none/);
    }
  });

  it("mirrors the same gutter on the dialog's fixed header and footer rows", () => {
    const mirrorRule = rules.find(
      (rule) =>
        rule.selector.includes('[role="dialog"]') &&
        rule.selector.includes("border-t") &&
        rule.selector.includes("border-b") &&
        hasDeclaration(rule.body, "overflow", "hidden") &&
        hasDeclaration(rule.body, "scrollbar-gutter", "stable"),
    );
    expect(mirrorRule).toBeDefined();
  });

  it("keeps the header and footer rows from shrinking like scroll containers", () => {
    // `overflow: hidden` makes the row a scroll container so the gutter
    // applies, but it also drops the automatic minimum size of a flex item:
    // a multi-line header and the footer could then shrink under a full-height
    // dialog and clip their last line. The row must keep its content height.
    const mirrorRule = rules.find(
      (rule) =>
        rule.selector.includes('[role="dialog"]') &&
        rule.selector.includes("border-t") &&
        rule.selector.includes("border-b") &&
        hasDeclaration(rule.body, "overflow", "hidden") &&
        hasDeclaration(rule.body, "scrollbar-gutter", "stable"),
    );
    expect(mirrorRule).toBeDefined();
    expect(
      hasDeclaration(mirrorRule!.body, "flex-shrink", "0") ||
        hasDeclaration(mirrorRule!.body, "flex", "none"),
    ).toBe(true);
  });
});
