// @vitest-environment node
import { describe, expect, it } from "vitest";
import { cookbookRows, splitInstructions } from "./instructionLayout";

const GROUPS = ["Dough", "Filling"];

const TEXT = [
  "Heat the oven first.",
  "",
  "## dough ",
  "1. Knead.",
  "### Resting",
  "Leave it an hour.",
  "",
  "## Serving",
  "Serve warm.",
  "",
  "## FILLING ##",
  "2. Fry the onions.",
].join("\n");

describe("splitInstructions", () => {
  it("cuts at the headings that name a group and keeps every line", () => {
    const blocks = splitInstructions(TEXT, GROUPS);

    expect(blocks.map((b) => [b.group, b.startLine])).toEqual([
      [null, 0],
      ["Dough", 2],
      [null, 7],
      ["Filling", 10],
    ]);
    expect(blocks.map((b) => b.source).join("\n")).toBe(TEXT);
    // A deeper heading stays with its group.
    expect(blocks[1].source).toContain("### Resting\nLeave it an hour.");
  });

  it("starts with the group when its heading is the first line", () => {
    const text = "## Dough\r\nKnead.\r\n";
    const blocks = splitInstructions(text, GROUPS);

    expect(blocks.map((b) => b.group)).toEqual(["Dough"]);
    expect(blocks.map((b) => b.source).join("\n")).toBe(text);
  });

  it("leaves text with no matching heading in one block", () => {
    const text = "## Preparation\nDough\n#Dough\nKnead the dough.";

    expect(splitInstructions(text, GROUPS)).toEqual([
      { group: null, startLine: 0, source: text },
    ]);
    expect(splitInstructions("", GROUPS)).toEqual([]);
  });
});

describe("cookbookRows", () => {
  const loose = { name: null, items: ["salt"] };
  const dough = { name: "Dough", items: ["flour"] };
  const filling = { name: "Filling", items: ["onion"] };
  const glaze = { name: "Glaze", items: ["sugar"] };

  it("puts each group beside its steps and the rest in the first row", () => {
    const rows = cookbookRows(TEXT, [loose, dough, filling, glaze]);

    expect(rows.map((row) => row.sections)).toEqual([
      [loose, dough, filling, glaze].filter((s) => s === loose || s === glaze),
      [dough],
      [],
      [filling],
    ]);
    expect(rows[0].steps).toBe("Heat the oven first.\n");
    // The group's name stands over its ingredients, not over the steps again.
    expect(rows[1].steps.startsWith("1. Knead.")).toBe(true);
    expect(rows[2].steps.startsWith("## Serving")).toBe(true);
    expect(rows[3].steps).toBe("2. Fry the onions.");
  });

  it("keeps the first group on top of the row that takes the rest", () => {
    const rows = cookbookRows("## Dough\nKnead.\n## Dough\nKnead again.", [
      loose,
      dough,
    ]);

    expect(rows).toEqual([
      { sections: [dough, loose], steps: "Knead." },
      { sections: [{ name: "Dough", items: [] }], steps: "Knead again." },
    ]);
  });

  it("puts everything in one row when no heading names a group", () => {
    const text = "## Preparation\nMix.";

    expect(cookbookRows(text, [loose, dough])).toEqual([
      { sections: [loose, dough], steps: text },
    ]);
    expect(cookbookRows("", [])).toEqual([{ sections: [], steps: "" }]);
  });
});
