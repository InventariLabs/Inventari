// @vitest-environment node
/**
 * The ratchet's judgement, without ESLint in the loop: what counts as growth,
 * as a paid debt and as an entry that silences nothing. A plugin rule reporting
 * a violation is the plugin's own job; the local row rule is exercised here on
 * the real config.
 */
import { ESLint } from "eslint";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  compareSnapshots,
  parseViolations,
  sortSnapshot,
} from "./check-a11y-baseline.mjs";

describe("parseViolations", () => {
  it("counts jsx-a11y findings per file and rule, relative to the root", () => {
    const results = [
      {
        filePath: "/app/src/components/ui/Sheet.tsx",
        messages: [
          { ruleId: "jsx-a11y/no-autofocus" },
          { ruleId: "jsx-a11y/no-autofocus" },
          { ruleId: "jsx-a11y/alt-text" },
          { ruleId: "no-console" },
          { ruleId: null },
        ],
      },
      { filePath: "/app/src/clean.tsx", messages: [{ ruleId: "no-console" }] },
    ];

    expect(parseViolations(results, "/app")).toEqual({
      "src/components/ui/Sheet.tsx": {
        "jsx-a11y/no-autofocus": 2,
        "jsx-a11y/alt-text": 1,
      },
    });
  });
});

describe("compareSnapshots", () => {
  const frozen = { "src/a.tsx": { "jsx-a11y/alt-text": 2 } };

  it("passes when nothing moved", () => {
    expect(compareSnapshots(structuredClone(frozen), frozen)).toEqual([]);
  });

  it("refuses a finding in a file the baseline does not know", () => {
    const errors = compareSnapshots(
      { ...frozen, "src/b.tsx": { "jsx-a11y/alt-text": 1 } },
      frozen,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("src/b.tsx → jsx-a11y/alt-text");
    expect(errors[0]).toContain("not in the baseline");
  });

  it("refuses a frozen finding that multiplied", () => {
    const errors = compareSnapshots(
      { "src/a.tsx": { "jsx-a11y/alt-text": 3 } },
      frozen,
    );
    expect(errors[0]).toContain("grew from 2 to 3");
  });

  it("refuses a new rule in a listed file", () => {
    const errors = compareSnapshots(
      { "src/a.tsx": { "jsx-a11y/alt-text": 2, "jsx-a11y/no-autofocus": 1 } },
      frozen,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("jsx-a11y/no-autofocus");
  });

  it("asks to lock a paid debt", () => {
    const errors = compareSnapshots(
      { "src/a.tsx": { "jsx-a11y/alt-text": 1 } },
      frozen,
    );
    expect(errors[0]).toContain("debt paid");
  });

  it("refuses an entry that silences nothing", () => {
    const errors = compareSnapshots({}, frozen);
    expect(errors[0]).toContain("no longer stands");
  });
});

describe("sortSnapshot", () => {
  it("orders files and rules so two runs write the same bytes", () => {
    const sorted = sortSnapshot({
      "src/b.tsx": { "jsx-a11y/b": 1, "jsx-a11y/a": 2 },
      "src/a.tsx": { "jsx-a11y/z": 1 },
    });
    expect(Object.keys(sorted)).toEqual(["src/a.tsx", "src/b.tsx"]);
    expect(Object.keys(sorted["src/b.tsx"])).toEqual([
      "jsx-a11y/a",
      "jsx-a11y/b",
    ]);
  });
});

describe("row-keyboard-route", () => {
  const eslint = new ESLint({ cwd: resolve(import.meta.dirname, "..") });

  const findings = async (row) => {
    const [result] = await eslint.lintText(
      `export function Planted({ rows, open, remove, navigate }) {\n  return rows.map((row) => (\n${row}\n  ));\n}\n`,
      { filePath: "src/components/Planted.tsx" },
    );
    return result.messages.filter(
      (message) => message.ruleId === "jsx-a11y/row-keyboard-route",
    ).length;
  };

  it.each([
    [
      "a row with nothing to press",
      "<tr key={row.id} onClick={() => open(row)}><td>{row.name}</td></tr>",
    ],
    [
      "a row whose only button does something else",
      "<tr key={row.id} onClick={() => open(row)}><td><button onClick={() => remove(row)}>x</button></td></tr>",
    ],
    [
      "a cell",
      "<td key={row.id} onClick={() => open(row)}>{row.name}</td>",
    ],
    [
      "a card going where no link of its own goes",
      "<Card key={row.id} onClick={() => navigate(`/a/${row.id}`)}><Link to={`/b/${row.id}`}>b</Link></Card>",
    ],
  ])(
    "refuses %s",
    async (_name, row) => {
      expect(await findings(row)).toBe(1);
    },
    30_000,
  );

  it.each([
    [
      "a button calling the same function",
      "<tr key={row.id} onClick={() => open(row)}><td><Button onClick={() => open(row)}>{row.name}</Button></td></tr>",
    ],
    [
      "a link to the same address",
      "<Card key={row.id} onClick={() => navigate(`/a/${row.id}`)}><Link to={`/a/${row.id}`}>a</Link></Card>",
    ],
    [
      "a product name link in a row that opens on a click",
      "<tr key={row.id} onClick={openOnRowClick(() => open(row))}><td><ProductNameLink onOpen={() => open(row)} /></td></tr>",
    ],
    [
      "keys of its own",
      "<tr key={row.id} tabIndex={0} onKeyDown={open} onClick={() => open(row)} />",
    ],
    [
      "a cell that only keeps the click from its row",
      "<td key={row.id} onClick={(e) => e.stopPropagation()} />",
    ],
  ])(
    "passes %s",
    async (_name, row) => {
      expect(await findings(row)).toBe(0);
    },
    30_000,
  );
});
