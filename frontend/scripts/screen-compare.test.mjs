// @vitest-environment node
/**
 * What the screen comparison does with its pictures and with the sources: where
 * two differ, whose screen an address is, and which windows nothing opens.
 */
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import {
  changedAreas,
  decodePng,
  homeOf,
  moduleOf,
  moduleRoutes,
  sourcesOf,
  unopenedReport,
  unopenedWindows,
  windowName,
  windowsOf,
} from "./screen-compare.mjs";
import { DIALOGS } from "./screen-layout-screens.mjs";

/** A picture of one grey, with the pixels of `dots` black. */
function grey(width, height, dots = []) {
  const data = Buffer.alloc(width * height * 3, 200);
  for (const [x, y] of dots) {
    const at = (y * width + x) * 3;
    data.fill(0, at, at + 3);
  }
  return { width, height, channels: 3, data };
}

/** A PNG of `rows`, each a filter type and the bytes it filtered. */
function png(width, rows) {
  const chunk = (type, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length);
    head.write(type, 4, "latin1");
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])));
    return Buffer.concat([head, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(rows.length, 4);
  header.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from(rows.flat()))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("decodePng", () => {
  it("undoes each of the five row filters", () => {
    // Two pixels a row. Every row reads back as 10 20 30 / 13 24 35.
    const file = png(2, [
      [0, 10, 20, 30, 13, 24, 35],
      [1, 10, 20, 30, 3, 4, 5],
      [2, 0, 0, 0, 0, 0, 0],
      [3, 5, 10, 15, 2, 2, 3],
      [4, 0, 0, 0, 0, 0, 0],
    ]);

    const { width, height, data } = decodePng(file);

    expect([width, height]).toEqual([2, 5]);
    for (let y = 0; y < height; y++) {
      expect([...data.subarray(y * 6, y * 6 + 6)]).toEqual([
        10, 20, 30, 13, 24, 35,
      ]);
    }
  });

  it("refuses a picture it would read wrongly", () => {
    const file = png(1, [[0, 1, 2, 3]]);
    file[8 + 8 + 8] = 16;

    expect(() => decodePng(file)).toThrow(/8-bit/);
  });
});

describe("changedAreas", () => {
  it("is empty for the same pixels", () => {
    expect(changedAreas(grey(40, 40), grey(40, 40))).toEqual([]);
  });

  it("boxes each changed place apart", () => {
    const after = grey(100, 100, [
      [2, 3],
      [60, 70],
      [61, 71],
    ]);

    expect(changedAreas(grey(100, 100), after)).toEqual([
      [2, 3, 1, 1],
      [60, 70, 2, 2],
    ]);
  });

  it("keeps two places of one row apart", () => {
    const after = grey(100, 20, [
      [5, 10],
      [80, 10],
    ]);

    expect(changedAreas(grey(100, 20), after)).toEqual([
      [5, 10, 1, 1],
      [80, 10, 1, 1],
    ]);
  });

  it("joins changes that nearly touch, through a later row too", () => {
    // Two columns 20px apart, bridged only by the row under them.
    const dots = [
      [10, 10],
      [30, 10],
      [10, 16],
      [16, 16],
      [23, 16],
      [30, 16],
    ];

    expect(changedAreas(grey(50, 50), grey(50, 50, dots))).toEqual([
      [10, 10, 21, 7],
    ]);
  });

  it("counts what only the larger picture covers", () => {
    expect(changedAreas(grey(30, 30), grey(30, 45))).toEqual([[0, 30, 30, 15]]);
    expect(changedAreas(grey(50, 30), grey(30, 30))).toEqual([[30, 0, 20, 30]]);
  });
});

const src = join(import.meta.dirname, "..", "src");

describe("moduleOf", () => {
  const routes = moduleRoutes(src);

  it("names the module that declares the route, whatever its parameters", () => {
    expect(moduleOf("/sales/orders/:offer", routes)).toBe("sales");
    expect(moduleOf("/inventory/items?search=x", routes)).toBe("inventory");
  });

  it("passes over a module that only lists another's screen in its menu", () => {
    expect(moduleOf("/partners", routes)).toBe("partners");
    expect(moduleOf("/inventory/locations", routes)).toBe("spaces");
  });

  it("names the module of a public page", () => {
    expect(moduleOf("/public/order", routes)).toBe("order_link");
  });

  it("calls a screen no module declares core", () => {
    expect(moduleOf("/launcher-of-nothing", routes)).toBe("core");
  });
});

describe("unopenedWindows", () => {
  const windows = windowsOf([
    {
      file: "modules/a/components/Panel.tsx",
      text: `
export function EditSheet() {
  return <Sheet open><ConfirmDialog open /></Sheet>;
}
const AskFirst = () => <ConfirmDialog open />;
function Drawer() {
  return <div role="dialog" />;
}
`,
    },
  ]);
  const names = (dialogs) =>
    unopenedWindows(windows, dialogs).map((w) => `${w.name} ${w.kind}`);

  it("lists every window and confirmation when nothing is opened", () => {
    expect(names([])).toEqual([
      "EditSheet window",
      "EditSheet confirmation",
      "AskFirst confirmation",
      "Drawer window",
    ]);
  });

  it("takes a named component's window as opened, not its confirmation", () => {
    expect(names([{ shows: ["a/EditSheet", "a/AskFirst"] }])).toEqual([
      "EditSheet confirmation",
      "Drawer window",
    ]);
  });

  it("keeps two modules' windows of one name apart", () => {
    const text = "function RequestSheet() {\n  return <Sheet open />;\n}\n";
    const both = windowsOf([
      { file: "modules/a/pages/Requests.tsx", text },
      { file: "modules/b/components/RequestSheet.tsx", text },
    ]);

    expect(
      unopenedWindows(both, [{ shows: ["b/RequestSheet"] }]).map(windowName),
    ).toEqual(["a/RequestSheet"]);
  });

  it("names them by module", () => {
    expect(unopenedReport(unopenedWindows(windows, []))).toEqual([
      "  a: EditSheet, EditSheet (confirmation), AskFirst (confirmation), Drawer",
    ]);
  });
});

describe("the windows the entries say they show", () => {
  const sources = sourcesOf(src);
  const componentsWith = (tag) =>
    sources.flatMap(({ file, text }) => {
      const components = [
        ...text.matchAll(
          /^(?:export\s+)?(?:default\s+)?(?:function|const)\s+([A-Z]\w*)/gm,
        ),
      ];
      return [...text.matchAll(tag)].map((use) =>
        windowName({
          module: homeOf(file),
          name: components.findLast((c) => c.index < use.index)?.[1],
        }),
      );
    });
  const shown = new Set(DIALOGS.flatMap((dialog) => dialog.shows));

  it("include every form that uses the shared sheet footer", () => {
    const forms = componentsWith(/<FormSheetFooter\b/g);

    expect(forms.length).toBeGreaterThan(20);
    expect(forms.filter((name) => !shown.has(name))).toEqual([]);
  });

  it("are components of the module they are named with", () => {
    const isThere = (shows) => {
      const [module, name] = shows.split("/");
      const declared = new RegExp(`(function|const) ${name}\\b`);
      return sources.some(
        ({ file, text }) => homeOf(file) === module && declared.test(text),
      );
    };

    expect([...shown].filter((shows) => !isThere(shows))).toEqual([]);
  });

  it("are each drawn in one file, so a name stands for one window", () => {
    const files = new Map();
    for (const window of windowsOf(sources)) {
      const name = windowName(window);
      files.set(name, new Set(files.get(name)).add(window.file));
    }

    expect([...shown].filter((name) => files.get(name)?.size > 1)).toEqual([]);
  });
});
