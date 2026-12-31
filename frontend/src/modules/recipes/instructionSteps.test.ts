// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  addStep,
  editorRows,
  editStep,
  readSteps,
  releaseGroup,
  removeStep,
  unheadedGroups,
  writeSteps,
  type StepChunk,
} from "./instructionSteps";

const GROUPS = [
  { key: 0, name: "Dough" },
  { key: 1, name: "Filling" },
];

const TEXT = [
  "Heat the oven first.",
  "",
  "## dough ##",
  "1. Knead.",
  "   - by hand",
  "2)   Rest.",
  "",
  "### Why",
  "It relaxes.",
  "",
  "## Serving",
  "Step 3: Serve",
  "  warm.",
  "Tip: with cream.",
  "",
  "## Filling",
  "4. Fry.",
  "```",
  "",
  "- not a list",
  "```",
  "",
  "",
].join("\n");

const stepsOf = (chunks: StepChunk[]) =>
  chunks.flatMap((c) => c.blocks).filter((b) => b.kind !== "blank");

const find = (chunks: StepChunk[], start: string) => {
  const block = stepsOf(chunks).find((b) => b.text.startsWith(start));
  if (!block) throw new Error(`no step ${start}`);
  return block;
};

describe("readSteps and writeSteps", () => {
  it.each([
    TEXT,
    "",
    "\n\n",
    "One line.",
    "## Dough",
    "## Dough\n",
    "## Dough\r\nKnead.\r\n\r\n## Filling\r\nFry.\r\n",
    "* a\n\n  still a\n\n* b\n",
    "   \n1. a\n \n",
    "01. a\n02. b",
    "1. a\n1. b\n1. c",
  ])("writes back what it read: %j", (text) => {
    expect(writeSteps(readSteps(text, GROUPS), GROUPS)).toBe(text);
  });

  it("offers each step without its number and indent", () => {
    const steps = stepsOf(readSteps(TEXT, GROUPS));

    expect(steps.map((b) => [b.kind, b.text])).toEqual([
      ["text", "Heat the oven first."],
      ["ordered", "Knead.\n- by hand"],
      ["ordered", "Rest."],
      ["heading", "Why"],
      ["text", "It relaxes."],
      ["heading", "Serving"],
      ["named", "Serve\n  warm."],
      ["text", "Tip: with cream."],
      ["ordered", "Fry.\n```\n\n- not a list\n```"],
    ]);
  });

  it("changes only the step that was edited", () => {
    const chunks = readSteps(TEXT, GROUPS);
    const edited = editStep(
      chunks,
      find(chunks, "Knead").key,
      "Mix.\nBriefly.",
    );

    expect(writeSteps(edited, GROUPS)).toBe(
      TEXT.replace("1. Knead.\n   - by hand", "1. Mix.\n   Briefly."),
    );
  });

  it("writes a renamed group's heading under its new name", () => {
    const chunks = readSteps(TEXT, GROUPS);
    const renamed = [{ key: 0, name: "Base" }, GROUPS[1]];

    expect(writeSteps(chunks, renamed)).toBe(
      TEXT.replace("## dough ##", "## Base"),
    );
  });

  it("keeps the heading of a group taken away, as text", () => {
    const chunks = releaseGroup(readSteps(TEXT, GROUPS), 0);

    expect(writeSteps(chunks, [GROUPS[1]])).toBe(TEXT);
    expect(find(chunks, "dough").kind).toBe("heading");
  });
});

describe("addStep", () => {
  it("numbers the new step and moves the ones after it", () => {
    const list = "## Dough\n1. Knead.\n2. Rest.\n\n## Filling\n3. Fry.";
    const chunks = readSteps(list, GROUPS);
    const added = addStep(chunks, GROUPS, 0, chunks[0].key);

    expect(writeSteps(added, GROUPS)).toBe(list);
    const typed = editStep(added, stepsOf(added)[2].key, "Roll.");
    expect(writeSteps(typed, GROUPS)).toBe(
      "## Dough\n1. Knead.\n2. Rest.\n3. Roll.\n\n## Filling\n4. Fry.",
    );
  });

  it("separates a new paragraph from the one above", () => {
    const chunks = readSteps("Knead the dough.", []);
    const added = addStep(chunks, [], null, chunks[0].key);
    const typed = editStep(added, stepsOf(added)[1].key, "Bake it.");

    expect(writeSteps(typed, [])).toBe("Knead the dough.\n\nBake it.");
  });

  it("heads the steps of a group that had none, in the groups' order", () => {
    let chunks = addStep([], GROUPS, 1);
    chunks = editStep(chunks, stepsOf(chunks)[0].key, "Fry.");
    chunks = addStep(chunks, GROUPS, 0);
    chunks = editStep(chunks, stepsOf(chunks)[0].key, "Knead.");

    expect(writeSteps(chunks, GROUPS)).toBe(
      "## Dough\n1. Knead.\n\n## Filling\n2. Fry.",
    );
  });

  it("puts the steps of a group with no name above the groups", () => {
    const groups = [...GROUPS, { key: 9, name: " " }];
    const chunks = addStep(readSteps("## Dough\nKnead.", GROUPS), groups, 9);
    const typed = editStep(chunks, stepsOf(chunks)[1].key, "Stir.");

    expect(writeSteps(typed, groups)).toBe("Stir.\n## Dough\nKnead.");
  });

  it("writes nothing for a step left empty", () => {
    const added = addStep(readSteps(TEXT, GROUPS), GROUPS, 1);

    expect(writeSteps(added, GROUPS)).toBe(TEXT);
  });
});

describe("removeStep", () => {
  it("closes the numbering over the step taken away", () => {
    const chunks = readSteps("1. a\n2. b\n3. c\n\n## Filling\n4. d", GROUPS);

    expect(writeSteps(removeStep(chunks, find(chunks, "b").key), GROUPS)).toBe(
      "1. a\n2. c\n\n## Filling\n3. d",
    );
    expect(writeSteps(removeStep(chunks, find(chunks, "c").key), GROUPS)).toBe(
      "1. a\n2. b\n\n## Filling\n3. d",
    );
  });

  it("starts a run at its old number when its first step goes", () => {
    const chunks = readSteps("1. a\n2. b\n\ntext\n\n1. c\n2. d", []);

    expect(writeSteps(removeStep(chunks, find(chunks, "c").key), [])).toBe(
      "1. a\n2. b\n\ntext\n\n1. d",
    );
  });
});

describe("editorRows", () => {
  const layout = (text: string, hasUngrouped: boolean) => {
    const chunks = readSteps(text, GROUPS);
    return editorRows(
      chunks,
      GROUPS,
      unheadedGroups(chunks, GROUPS),
      hasUngrouped,
    ).map((row) => [row.group, row.lists]);
  };

  it("follows the order of the text, the ungrouped lines on top", () => {
    const text = "## Filling\nFry.\n\n## Dough\nKnead.";

    expect(layout(text, true)).toEqual([
      [1, [1, null]],
      [0, [0]],
    ]);
  });

  it("gives each group a row when none has steps yet", () => {
    expect(layout("", false)).toEqual([
      [0, [0]],
      [1, [1]],
    ]);
    expect(layout("", true)).toEqual([
      [null, [null]],
      [0, [0]],
      [1, [1]],
    ]);
  });

  it("keeps groups beside text that heads none of them", () => {
    expect(layout("Knead, then fry.", false)).toEqual([[null, [0, 1]]]);
  });

  it("lists a group headed twice once", () => {
    expect(layout("## Dough\na\n## Filling\nb\n## Dough\nc", false)).toEqual([
      [0, [0]],
      [1, [1]],
      [0, []],
    ]);
  });
});
