// @vitest-environment node
/**
 * The gate reads the theme as configured, so these tests pin both sides of
 * the line it draws: Tailwind's literal palette (`bg-white`, `text-zinc-900`,
 * a red or amber step the theme leaves literal) is refused, and the theme's
 * variables (`text-on`, `bg-surface-card`, red's 50–200 tints and 600–800
 * text steps, the primary ramp) pass.
 */
import { describe, expect, it } from "vitest";

import { PRINT, isScanned, rawClassesIn, rose } from "./check-raw-palette.mjs";

const raw = (source) => rawClassesIn(source).map((found) => found.text);

describe("check-raw-palette — a colour that ignores the theme", () => {
  it("refuses the literal palette a dark page keeps bright", () => {
    expect(
      raw('<div className="bg-white text-zinc-900 border-zinc-200">x</div>'),
    ).toEqual(["bg-white", "text-zinc-900", "border-zinc-200"]);
  });

  it("refuses a status step the theme leaves literal", () => {
    expect(raw('<p className="text-red-500 bg-red-50">x</p>')).toEqual([
      "text-red-500",
    ]);
  });

  it("reads a class that a template hole follows at once", () => {
    expect(
      raw(
        "<p className={`text-amber-500 dark:text-amber-400${wide ? ' w-12' : ''}`}>x</p>",
      ),
    ).toEqual(["text-amber-500", "dark:text-amber-400"]);
  });

  it("passes the theme's own tokens and tints", () => {
    expect(
      raw(
        '<div className="text-on text-on-muted bg-surface-card border-border bg-red-50 text-on-danger bg-primary-50 border-primary-600">x</div>',
      ),
    ).toEqual([]);
  });

  it("passes the keywords that take the colour around them", () => {
    expect(
      raw('<p className="text-inherit border-transparent bg-current">x</p>'),
    ).toEqual([]);
  });

  it("reads variants, sides and opacity", () => {
    expect(
      raw(
        '<p className="hover:bg-zinc-100 border-b-zinc-200 bg-black/50 dark:text-on">x</p>',
      ),
    ).toEqual(["hover:bg-zinc-100", "border-b-zinc-200", "bg-black/50"]);
  });

  it("refuses an arbitrary colour and passes one built on a variable", () => {
    expect(
      raw(
        '<div className="bg-[#fafafa] bg-[repeating-linear-gradient(45deg,#e4e4e7_0_4px,#f4f4f5_4px_8px)] bg-[rgb(var(--surface-card))]">x</div>',
      ),
    ).toEqual([
      "bg-[#fafafa]",
      "bg-[repeating-linear-gradient(45deg,#e4e4e7_0_4px,#f4f4f5_4px_8px)]",
    ]);
  });

  it("leaves the printed page alone and ignores comments", () => {
    expect(
      raw(
        '// bg-white was here\n<div className="print:bg-white print:text-black">x</div>',
      ),
    ).toEqual([]);
  });

  it("counts lines from one", () => {
    expect(rawClassesIn('\n<p className="bg-white">x</p>')).toEqual([
      { line: 2, text: "bg-white" },
    ]);
  });

  it("does not read a non-colour utility as a colour", () => {
    expect(
      raw('<p className="text-sm border-2 ring-1 bg-cover outline-none">x</p>'),
    ).toEqual([]);
  });
});

describe("check-raw-palette — against the line the change is merged onto", () => {
  const was = '<div className="bg-white text-zinc-900">x</div>';

  it("passes a file whose raw classes fell", () => {
    expect(
      rose(
        { "src/modules/a/A.tsx": '<div className="bg-white text-on">x</div>' },
        [
          {
            path: "src/modules/a/A.tsx",
            from: "src/modules/a/A.tsx",
            before: was,
          },
        ],
      ),
    ).toEqual([]);
  });

  it("passes an untouched file whatever its count", () => {
    expect(
      rose(
        {
          "src/modules/a/A.tsx": was,
          "src/modules/b/B.tsx":
            '<p className="bg-white bg-zinc-50 text-zinc-500 border-zinc-200">x</p>',
        },
        [
          {
            path: "src/modules/a/A.tsx",
            from: "src/modules/a/A.tsx",
            before: was,
          },
        ],
      ),
    ).toEqual([]);
  });

  it("fails a file whose count rose and names the new class and its line", () => {
    expect(
      rose(
        {
          "src/modules/a/A.tsx":
            was + '\n<p className="text-zinc-900 text-amber-500">y</p>',
        },
        [
          {
            path: "src/modules/a/A.tsx",
            from: "src/modules/a/A.tsx",
            before: was,
          },
        ],
      ),
    ).toEqual([
      {
        file: "src/modules/a/A.tsx",
        count: 4,
        allowed: 2,
        added: [
          { line: 1, text: "text-zinc-900" },
          { line: 2, text: "text-zinc-900" },
          { line: 2, text: "text-amber-500" },
        ],
      },
    ]);
  });

  it("fails a new file with one raw class, and a rename git did not see", () => {
    expect(
      rose({ "src/modules/a/New.tsx": '<p className="bg-white">x</p>' }, [
        { path: "src/modules/a/New.tsx", from: null, before: null },
      ]),
    ).toEqual([
      {
        file: "src/modules/a/New.tsx",
        count: 1,
        allowed: 0,
        added: [{ line: 1, text: "bg-white" }],
      },
    ]);
  });

  it("compares a rename git saw with the file it was", () => {
    expect(
      rose({ "src/modules/a/Moved.tsx": was }, [
        {
          path: "src/modules/a/Moved.tsx",
          from: "src/modules/a/A.tsx",
          before: was,
        },
      ]),
    ).toEqual([]);
  });

  it("leaves print previews and tests alone", () => {
    const print = Object.keys(PRINT)[0];
    expect(
      rose(
        {
          [print]: was,
          "src/modules/a/__tests__/A.test.tsx": was,
        },
        [
          { path: print, from: null, before: null },
          {
            path: "src/modules/a/__tests__/A.test.tsx",
            from: null,
            before: null,
          },
        ],
      ),
    ).toEqual([]);
  });

  it("gives every print preview its reason", () => {
    for (const [file, reason] of Object.entries(PRINT)) {
      expect(file).toMatch(/^src\/modules\/.+\.tsx$/);
      expect(reason.length).toBeGreaterThan(10);
    }
  });

  it("scans module sources, not their tests", () => {
    expect(isScanned("src/modules/rentals/pages/TodayPage.tsx")).toBe(true);
    expect(isScanned("src/modules/rentals/api/rentals.ts")).toBe(true);
    expect(isScanned("src/modules/rentals/__tests__/pages.test.tsx")).toBe(
      false,
    );
    expect(isScanned("src/modules/rentals/lib/datetime.test.ts")).toBe(false);
    expect(isScanned("src/modules/rentals/i18n/en.json")).toBe(false);
  });
});
