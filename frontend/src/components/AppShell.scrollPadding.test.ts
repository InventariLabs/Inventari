// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A control the browser scrolls into view on a phone must clear the fixed
 * bottom module navigation: otherwise the bottom of the page is covered by
 * the bar and a scroll-into-view lands under it.
 */
describe("AppShell — the shell root pads scrolls past the fixed bars", () => {
  const css = readFileSync(join(__dirname, "..", "index.css"), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
  const shellBlock = /html\.app-shell\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  const desktopBlock =
    /@media\s*\(min-width:\s*768px\)\s*\{\s*html\.app-shell\s*\{([^}]*)\}/.exec(
      css,
    )?.[1] ?? "";

  it("keeps the top padding for the fixed app bar", () => {
    expect(css).toMatch(
      /--app-bar-height\s*:\s*calc\(3\.5rem \+ env\(safe-area-inset-top/,
    );
    expect(shellBlock).toMatch(
      /scroll-padding-top\s*:[^;]*var\(--app-bar-height\)/,
    );
    expect(desktopBlock).toMatch(
      /scroll-padding-top\s*:[^;]*var\(--app-bar-height\) \+ var\(--module-nav-height\)/,
    );
  });

  it("knows the module menu as taller under a finger, whose entries are 44px", () => {
    expect(css.match(/--module-nav-height\s*:\s*[\d.]+rem/g)).toEqual([
      "--module-nav-height: 2.75rem",
      "--module-nav-height: 3.25rem",
    ]);
    expect(css).toMatch(
      /@media \(pointer: coarse\) \{\s*:root \{\s*--module-nav-height: 3\.25rem/,
    );
  });

  it("clears the fixed phone module navigation and a pinned action bar at the bottom", () => {
    expect(shellBlock).toMatch(
      /scroll-padding-bottom\s*:[^;]*var\(--mobile-nav-height\)[^;]*env\(safe-area-inset-bottom/,
    );
    expect(shellBlock).toMatch(
      /scroll-padding-bottom\s*:[^;]*var\(--sticky-action-clearance/,
    );
  });

  it("clears a pinned action bar on a wide screen too, and nothing when there is none", () => {
    expect(desktopBlock).toMatch(
      /scroll-padding-bottom\s*:[^;]*var\(--sticky-action-clearance,\s*0px\)/,
    );
  });
});
