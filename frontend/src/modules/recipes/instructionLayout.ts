/**
 * How a recipe's instructions meet its ingredient groups. The instructions stay
 * one Markdown text; a heading that carries a group's name puts the steps under
 * it beside that group.
 */

/** A run of consecutive source lines of the instructions. */
export interface InstructionBlock {
  /** The ingredient group whose heading opens the block; null for other text. */
  group: string | null;
  /** The block's first line in the source, counted from 0. */
  startLine: number;
  /** The lines as written, the heading included. */
  source: string;
}

const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.*)$/;

function readHeading(line: string): { level: number; title: string } | null {
  const match = HEADING_RE.exec(line.replace(/\r$/, ""));
  if (!match) return null;
  // A closing run of #s is Markdown's, not part of the title.
  const title = match[2].replace(/(^|[ \t])#+[ \t]*$/, "").trim();
  return { level: match[1].length, title };
}

/** Group names are compared ignoring case and outer spaces. */
export function groupKey(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Cuts the instructions at the headings that name a group. No line is dropped:
 * the blocks' sources joined with a newline are the text again.
 *
 * A group's block runs to the next group heading, or to another heading of the
 * same or a higher level; deeper subheadings stay inside it.
 */
export function splitInstructions(
  text: string,
  groupNames: string[],
): InstructionBlock[] {
  if (!text) return [];
  const names = new Map(groupNames.map((name) => [groupKey(name), name]));
  const lines = text.split("\n");
  const starts: { line: number; group: string | null }[] = [
    { line: 0, group: null },
  ];
  // The level of the heading that opened the current group's block.
  let groupLevel = 0;
  lines.forEach((line, index) => {
    const heading = readHeading(line);
    if (!heading) return;
    const group = names.get(groupKey(heading.title)) ?? null;
    const closesGroup = groupLevel > 0 && heading.level <= groupLevel;
    if (group === null && !closesGroup) return;
    starts.push({ line: index, group });
    groupLevel = group === null ? 0 : heading.level;
  });
  return starts.flatMap(({ line, group }, i) => {
    const end = starts[i + 1]?.line ?? lines.length;
    // Only a heading on the very first line leaves nothing before it.
    if (end === line) return [];
    return [
      { group, startLine: line, source: lines.slice(line, end).join("\n") },
    ];
  });
}

/** Ingredient lines under one name, or under none. */
export interface IngredientSection<T> {
  name: string | null;
  items: T[];
}

/** One row of the cookbook page: ingredients, and the steps beside them. */
export interface CookbookRow<T> {
  sections: IngredientSection<T>[];
  /** Markdown; empty where no text stands beside the ingredients. */
  steps: string;
}

/** A matched block's text without the heading: the group's name stands over the
 * ingredients instead. */
function stepsOf({ group, source }: InstructionBlock): string {
  if (group === null) return source;
  const firstBreak = source.indexOf("\n");
  return firstBreak === -1 ? "" : source.slice(firstBreak + 1);
}

/**
 * Lays the sections beside their steps, in the order of the instructions.
 * Sections no heading names go with the first row. With no heading matched,
 * everything is one row.
 */
export function cookbookRows<T>(
  instructions: string,
  sections: IngredientSection<T>[],
): CookbookRow<T>[] {
  const blocks = splitInstructions(
    instructions,
    sections.flatMap(({ name }) => (name ? [name] : [])),
  );
  if (blocks.every((block) => block.group === null)) {
    return [{ sections, steps: instructions }];
  }
  const unplaced = new Set(sections);
  const rows = blocks
    // Blank lines before the first heading are not a row of their own.
    .filter((block) => block.group !== null || block.source.trim() !== "")
    .map((block): CookbookRow<T> => {
      const steps = stepsOf(block);
      const { group } = block;
      if (group === null) return { sections: [], steps };
      const own = [...unplaced].filter(
        ({ name }) => name !== null && groupKey(name) === groupKey(group),
      );
      own.forEach((section) => unplaced.delete(section));
      // A group headed twice is named again, its ingredients listed once.
      return {
        sections: own.length > 0 ? own : [{ name: group, items: [] }],
        steps,
      };
    });
  // A matched row keeps its own group on top, level with its heading.
  rows[0].sections = [...rows[0].sections, ...unplaced];
  return rows;
}
