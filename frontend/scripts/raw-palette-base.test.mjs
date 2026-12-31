// @vitest-environment node
/**
 * The host half reads git's own listing; these tests pin how each kind of
 * change reaches the check: a modified file is compared with itself, a rename
 * git saw with its old path, and an added, copied or untracked file starts
 * at none.
 */
import { describe, expect, it } from "vitest";

import { touchedSources } from "./raw-palette-base.mjs";

describe("raw-palette-base — what the change touched", () => {
  it("reads each kind of change git lists", () => {
    expect(
      touchedSources(
        [
          "M\tsrc/modules/a/A.tsx",
          "A\tsrc/modules/a/New.tsx",
          "D\tsrc/modules/a/Gone.tsx",
          "R087\tsrc/modules/a/Old.tsx\tsrc/modules/b/Moved.tsx",
          "C075\tsrc/modules/a/A.tsx\tsrc/modules/a/Copy.tsx",
          "T\tsrc/modules/a/api.ts",
          "M\tsrc/modules/a/i18n/en.json",
          "",
        ].join("\n"),
        "src/modules/a/Draft.tsx\nsrc/modules/a/notes.md\n",
      ),
    ).toEqual([
      { path: "src/modules/a/A.tsx", from: "src/modules/a/A.tsx" },
      { path: "src/modules/a/New.tsx", from: null },
      { path: "src/modules/b/Moved.tsx", from: "src/modules/a/Old.tsx" },
      { path: "src/modules/a/Copy.tsx", from: null },
      { path: "src/modules/a/api.ts", from: "src/modules/a/api.ts" },
      { path: "src/modules/a/Draft.tsx", from: null },
    ]);
  });

  it("reads an empty change as nothing touched", () => {
    expect(touchedSources("", "")).toEqual([]);
  });
});
