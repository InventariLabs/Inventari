// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import {
  catalogueIndex,
  countImporters,
  page,
} from "./build-component-catalogue.mjs";

const src = mkdtempSync(join(tmpdir(), "catalogue-"));
afterAll(() => rmSync(src, { recursive: true, force: true }));

const write = (file, text) => {
  mkdirSync(dirname(join(src, file)), { recursive: true });
  writeFileSync(join(src, file), text);
};

describe("countImporters", () => {
  it("counts the files of the program, not its tests or type imports", () => {
    write(
      "module-sdk.ts",
      'export { Button } from "@/components/ui/Button";\n',
    );
    write("pages/A.tsx", 'import { Button } from "@/components/ui/Button";\n');
    write("components/B.tsx", 'import { Button } from "./ui/Button";\n');
    write("modules/m/C.tsx", 'import { Button } from "@/module-sdk";\n');
    write("pages/D.ts", 'import type { B } from "@/components/ui/Button";\n');
    write("pages/A.test.tsx", 'import "@/components/ui/Button";\n');
    write("test/setup.ts", 'import "@/components/ui/Button";\n');

    expect(countImporters(src).get("Button")).toBe(3);
  });
});

describe("catalogueIndex", () => {
  const groups = [
    {
      name: "Okna",
      elements: [
        {
          id: "panel",
          name: "Okno",
          sentence: "W {Sheet}, w {Tabs}.",
          window: true,
        },
        { id: "base", name: "Kolory", sentence: "Wszędzie." },
      ],
    },
  ];

  it("says the counts in the sentences and marks what covers the screen", () => {
    const counts = new Map([
      ["Sheet", 160],
      ["Tabs", 1],
    ]);

    expect(catalogueIndex(groups, counts, "abc")).toEqual({
      commit: "abc",
      groups: [
        {
          name: "Okna",
          elements: [
            {
              id: "panel",
              name: "Okno",
              sentence: "W 160 plikach, w 1 pliku.",
              window: true,
            },
            {
              id: "base",
              name: "Kolory",
              sentence: "Wszędzie.",
              window: false,
            },
          ],
        },
      ],
    });
  });

  it("refuses a sentence about a control nothing imports", () => {
    expect(() => catalogueIndex(groups, new Map(), "abc")).toThrow(/Sheet/);
  });
});

describe("page", () => {
  it("keeps a script that writes a closing tag inside its element", () => {
    const html = page('a="</script><!--"', "");

    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).not.toContain("<!--");
  });
});
