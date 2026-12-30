/**
 * The instructions of a recipe as steps a person edits one at a time. The
 * instructions stay one Markdown text: reading it and writing it back gives the
 * same characters, and an edit changes only the lines of the step edited.
 */
import { STEP_RE, TIP_RE } from "./constants/instructionPrefixes";
import { splitInstructions } from "./instructionLayout";

export type StepKind =
  "ordered" | "bullet" | "named" | "heading" | "text" | "blank";

export interface StepBlock {
  key: number;
  kind: StepKind;
  /** What opens the first line, such as "1. " or "Step 2: ". */
  marker: string;
  /** Put before every further line, so it stays inside its list item. */
  indent: string;
  text: string;
  /** The blank lines that follow. */
  gap: string[];
  number: number | null;
  /** Numbered one higher than the numbered step before it. */
  continues: boolean;
  /** Typed here, so nothing is written for it while it is empty. */
  touched?: boolean;
  added?: boolean;
}

/** A stretch of the instructions: a group's steps, or text under no group. */
export interface StepChunk {
  key: number;
  /** The group's key; null for text under no group. */
  group: number | null;
  /** The group's heading line as written; null where the text has none. */
  heading: string | null;
  /** The group's name when the text was read. */
  headedAs: string;
  blocks: StepBlock[];
}

export interface StepGroup {
  key: number;
  name: string;
}

interface Opening {
  kind: StepKind;
  marker: string;
  number: number | null;
}

const ORDERED_RE = /^ {0,3}(\d{1,9})[.)][ \t]+/;
const BULLET_RE = /^ {0,3}[-*+][ \t]+/;
const HEADING_RE = /^ {0,3}#{1,6}[ \t]+/;
const FENCE_RE = /^ {0,3}(```|~~~)/;

/** What a line opens, or null for a line of running text. */
function readOpening(line: string): Opening | null {
  const clean = line.replace(/\s+$/, "");
  const heading = HEADING_RE.exec(line);
  if (heading) return { kind: "heading", marker: heading[0], number: null };
  const ordered = ORDERED_RE.exec(line);
  if (ordered) {
    return { kind: "ordered", marker: ordered[0], number: Number(ordered[1]) };
  }
  const bullet = BULLET_RE.exec(line);
  if (bullet) return { kind: "bullet", marker: bullet[0], number: null };
  const named = STEP_RE.exec(clean.trimStart());
  if (named) {
    const marker = clean.slice(0, clean.length - named[2].length);
    return { kind: "named", marker, number: Number(named[1]) };
  }
  if (TIP_RE.test(clean.trimStart())) {
    return { kind: "text", marker: "", number: null };
  }
  return null;
}

const isList = (kind: StepKind) => kind === "ordered" || kind === "bullet";
const isNumbered = (kind: StepKind) => kind === "ordered" || kind === "named";
const isBlank = (line: string) => line.trim() === "";

interface OpenBlock extends Opening {
  lines: string[];
}

function closeBlock(open: OpenBlock, gap: string[], key: number): StepBlock {
  const { kind, marker, number, lines } = open;
  const [first = "", ...rest] = lines;
  let indent = isList(kind) ? " ".repeat(marker.length) : "";
  const indented = rest.every(
    (line) =>
      line === "" || (line.startsWith(indent) && line.length > indent.length),
  );
  if (!indented) indent = "";
  const text = [first.slice(marker.length)]
    .concat(rest.map((line) => line.slice(indent.length)))
    .join("\n");
  return { key, kind, marker, indent, text, gap, number, continues: false };
}

/** Whether a line belongs to the block above it. */
function carriesOn(
  open: OpenBlock,
  line: string,
  opening: Opening | null,
  afterBlank: boolean,
): boolean {
  if (open.kind === "heading" || open.kind === "blank") return false;
  const depth = line.length - line.trimStart().length;
  if (
    (isList(open.kind) || open.kind === "named") &&
    depth >= open.marker.length
  )
    return true;
  return !opening && !afterBlank;
}

function readBlocks(lines: string[], nextKey: () => number): StepBlock[] {
  const blocks: StepBlock[] = [];
  let open: OpenBlock | null = null;
  let gap: string[] = [];
  let fence: string | null = null;
  const close = () => {
    if (open) blocks.push(closeBlock(open, gap, nextKey()));
    else if (gap.length > 0) {
      const blank = { kind: "blank", marker: "", number: null } as const;
      blocks.push(closeBlock({ ...blank, lines: [] }, gap, nextKey()));
    }
    gap = [];
  };
  for (const line of lines) {
    if (fence === null && isBlank(line)) {
      gap.push(line);
      continue;
    }
    const opening = fence === null ? readOpening(line) : null;
    if (
      open &&
      (fence !== null || carriesOn(open, line, opening, gap.length > 0))
    ) {
      open.lines.push(...gap, line);
      gap = [];
    } else {
      close();
      open = {
        ...(opening ?? { kind: "text", marker: "", number: null }),
        lines: [line],
      };
    }
    const mark = FENCE_RE.exec(line)?.[1];
    if (mark && fence === null) fence = mark;
    else if (mark === fence) fence = null;
  }
  close();
  return blocks;
}

function nextKeyOf(chunks: StepChunk[]): () => number {
  let key = Math.max(
    0,
    ...chunks.flatMap((chunk) => [
      chunk.key,
      ...chunk.blocks.map((b) => b.key),
    ]),
  );
  return () => ++key;
}

/** Marks each numbered step that counts on from the one before it. */
function markRuns(chunks: StepChunk[]) {
  let previous: number | null = null;
  for (const block of chunks.flatMap((chunk) => chunk.blocks)) {
    if (!isNumbered(block.kind) || block.number === null) continue;
    block.continues = previous !== null && block.number === previous + 1;
    previous = block.number;
  }
}

/** Cuts the instructions into each group's steps and the text around them. */
export function readSteps(text: string, groups: StepGroup[]): StepChunk[] {
  const byName = new Map(groups.map((g) => [g.name.trim().toLowerCase(), g]));
  let key = 0;
  const nextKey = () => ++key;
  const chunks = splitInstructions(
    text,
    groups.map((g) => g.name),
  ).map(({ group: name, source }): StepChunk => {
    const group = name ? byName.get(name.trim().toLowerCase()) : undefined;
    const lines = source.split("\n");
    const heading = group ? (lines.shift() ?? null) : null;
    return {
      key: nextKey(),
      group: group?.key ?? null,
      heading,
      headedAs: group?.name ?? "",
      blocks: readBlocks(lines, nextKey),
    };
  });
  markRuns(chunks);
  return chunks;
}

function headingLine(chunk: StepChunk, name: string): string | null {
  const { heading, headedAs } = chunk;
  if (heading === null) return name ? `## ${name}` : null;
  if (!name || name === headedAs.trim()) return heading;
  const marker = HEADING_RE.exec(heading)?.[0] ?? "## ";
  return `${marker}${name}${heading.endsWith("\r") ? "\r" : ""}`;
}

/** Takes the blank lines off the end of what is written. */
function popBlanks(lines: string[]): string[] {
  let end = lines.length;
  while (end > 0 && isBlank(lines[end - 1])) end -= 1;
  return lines.splice(end);
}

const isEmpty = (block: StepBlock) => !!block.touched && isBlank(block.text);

function blockLines(block: StepBlock, number: number | null): string[] {
  const [first, ...rest] = block.text.split("\n");
  const marker =
    number === null
      ? block.marker
      : block.marker.replace(/\d+/, (digits) =>
          Number(digits) === number ? digits : String(number),
        );
  return [
    marker + first,
    ...rest.map((line) => (line ? block.indent + line : "")),
  ];
}

/** Chunks in the order they are written. A group with no name yet has no
 * heading to stand under, so its steps go with the text above the groups. */
function writingOrder(chunks: StepChunk[], names: Map<number, string>) {
  const unnamed = chunks.filter(
    (c) => c.group !== null && c.heading === null && !names.get(c.group),
  );
  const rest = chunks.filter((c) => !unnamed.includes(c));
  const at = rest.findIndex((c) => c.group !== null);
  rest.splice(at === -1 ? rest.length : at, 0, ...unnamed);
  return rest;
}

/** The text written back, and the number each numbered step gets in it. */
export function composeSteps(chunks: StepChunk[], groups: StepGroup[]) {
  const numbers = new Map<number, number>();
  const names = new Map(groups.map((g) => [g.key, g.name.trim()]));
  const lines: string[] = [];
  let number: number | null = null;
  let previous: StepKind = "blank";

  const push = (block: StepBlock) => {
    if (isEmpty(block)) {
      // Not written, so it takes no number from the steps after it.
      if (isNumbered(block.kind)) numbers.set(block.key, (number ?? 0) + 1);
      const written = popBlanks(lines);
      lines.push(...(block.gap.length > written.length ? block.gap : written));
      return;
    }
    let next: number | null = null;
    if (isNumbered(block.kind)) {
      next =
        block.continues && number !== null ? number + 1 : (block.number ?? 1);
      number = next;
      numbers.set(block.key, next);
    }
    if (block.kind === "blank") {
      lines.push(...block.gap);
      return;
    }
    if (block.added) {
      // Goes right after the step above, before the blank lines closing it.
      const closing = popBlanks(lines);
      const paragraph = block.kind === "text" || previous === "text";
      if (paragraph && lines.length > 0) lines.push("");
      lines.push(...blockLines(block, next), ...closing);
    } else {
      lines.push(...blockLines(block, next), ...block.gap);
    }
    previous = block.kind;
  };

  for (const chunk of writingOrder(chunks, names)) {
    const name = chunk.group === null ? "" : (names.get(chunk.group) ?? "");
    if (chunk.group !== null && chunk.heading === null) {
      if (chunk.blocks.every(isEmpty)) {
        chunk.blocks.forEach(push);
        continue;
      }
      // A group the text has not headed yet.
      const closing = popBlanks(lines);
      const heading = headingLine(chunk, name);
      if (heading !== null) {
        if (lines.length > 0) lines.push("");
        lines.push(heading);
      }
      chunk.blocks.forEach(push);
      lines.push(...closing);
      continue;
    }
    if (chunk.group !== null) {
      const heading = headingLine(chunk, name);
      if (heading !== null) lines.push(heading);
      previous = "heading";
    }
    chunk.blocks.forEach(push);
  }
  return { text: lines.join("\n"), numbers };
}

/** The instructions as one Markdown text again. */
export function writeSteps(chunks: StepChunk[], groups: StepGroup[]): string {
  return composeSteps(chunks, groups).text;
}

const mapBlocks = (
  chunks: StepChunk[],
  change: (blocks: StepBlock[]) => StepBlock[],
) => chunks.map((chunk) => ({ ...chunk, blocks: change(chunk.blocks) }));

export function editStep(
  chunks: StepChunk[],
  key: number,
  text: string,
): StepChunk[] {
  return mapBlocks(chunks, (blocks) =>
    blocks.map((b) => (b.key === key ? { ...b, text, touched: true } : b)),
  );
}

/** A step numbered or marked like the ones the recipe already has. */
function newBlock(
  chunks: StepChunk[],
  target: StepChunk | undefined,
  key: number,
): StepBlock {
  const all = chunks.flatMap((chunk) => chunk.blocks);
  const listed = (blocks: StepBlock[]) =>
    blocks.filter((b) => isList(b.kind) || b.kind === "named").at(-1);
  const like = listed(target?.blocks ?? []) ?? listed(all);
  const shape: Pick<StepBlock, "kind" | "marker" | "indent"> =
    like ??
    (all.some((b) => b.kind === "text")
      ? { kind: "text", marker: "", indent: "" }
      : { kind: "ordered", marker: "1. ", indent: "   " });
  return {
    key,
    kind: shape.kind,
    marker: shape.marker,
    indent: shape.indent,
    text: "",
    gap: [],
    number: null,
    continues: true,
    touched: true,
    added: true,
  };
}

/**
 * Adds an empty step at the end of a chunk. A group the text has no steps for
 * gets its chunk in the groups' order; text under no group goes first.
 */
export function addStep(
  chunks: StepChunk[],
  groups: StepGroup[],
  group: number | null,
  chunkKey?: number,
): StepChunk[] {
  const nextKey = nextKeyOf(chunks);
  const target = chunks.find((c) => c.key === chunkKey);
  const block = newBlock(chunks, target, nextKey());
  if (target) {
    return chunks.map((c) =>
      c === target ? { ...c, blocks: [...c.blocks, block] } : c,
    );
  }
  const chunk = {
    key: nextKey(),
    group,
    heading: null,
    headedAs: "",
    blocks: [block],
  };
  if (group === null) return [chunk, ...chunks];
  const order = groups.map((g) => g.key);
  const at = chunks.findIndex(
    (c) => c.group !== null && order.indexOf(c.group) > order.indexOf(group),
  );
  const next = [...chunks];
  next.splice(at === -1 ? chunks.length : at, 0, chunk);
  return next;
}

export function removeStep(chunks: StepChunk[], key: number): StepChunk[] {
  const all = chunks.flatMap((chunk) => chunk.blocks);
  const index = all.findIndex((b) => b.key === key);
  const gone = all[index];
  if (!gone) return chunks;
  // The step above keeps the wider spacing of the two.
  const above = all[index - 1];
  // A run that loses its first step starts at that number still.
  const heir =
    isNumbered(gone.kind) && !gone.continues
      ? all.slice(index + 1).find((b) => isNumbered(b.kind))
      : undefined;
  return mapBlocks(chunks, (blocks) =>
    blocks
      .filter((b) => b.key !== key)
      .map((b) => {
        if (b === above && gone.gap.length > b.gap.length) {
          return { ...b, gap: gone.gap };
        }
        if (b === heir && b.continues) {
          return { ...b, continues: false, number: gone.number };
        }
        return b;
      }),
  );
}

/** A group taken away leaves its heading in place, as ordinary text. */
export function releaseGroup(chunks: StepChunk[], group: number): StepChunk[] {
  const nextKey = nextKeyOf(chunks);
  return chunks.map((chunk) => {
    if (chunk.group !== group) return chunk;
    const heading =
      chunk.heading === null
        ? []
        : readBlocks([chunk.heading], nextKey).slice(0, 1);
    return {
      ...chunk,
      group: null,
      heading: null,
      headedAs: "",
      blocks: [...heading, ...chunk.blocks],
    };
  });
}

/** A row of the editor: a chunk of steps beside the ingredients of the groups. */
export interface EditorRow {
  chunk: StepChunk | null;
  /** The group whose steps the row holds. */
  group: number | null;
  /** The ingredient groups listed in the row; null for the ungrouped lines. */
  lists: (number | null)[];
}

const hasText = (chunk: StepChunk) =>
  chunk.blocks.some((b) => b.kind !== "blank");

/** The groups a recipe names that its unheaded text already speaks for. */
export function unheadedGroups(
  chunks: StepChunk[],
  groups: StepGroup[],
): number[] {
  if (!chunks.some((c) => c.group === null && hasText(c))) return [];
  const headed = new Set(chunks.map((c) => c.group));
  return groups.map((g) => g.key).filter((key) => !headed.has(key));
}

/**
 * Lays the groups beside their steps as the recipe page does, in the order of
 * the text. `unheaded` groups stay in the first row, beside that text.
 */
export function editorRows(
  chunks: StepChunk[],
  groups: StepGroup[],
  unheaded: number[],
  hasUngrouped: boolean,
): EditorRow[] {
  const listed = new Set<number>();
  const rows = chunks
    .filter((c) => c.group !== null || hasText(c))
    .map((chunk): EditorRow => {
      const { group } = chunk;
      const first = group !== null && !listed.has(group);
      if (first) listed.add(group);
      return { chunk, group, lists: first ? [group] : [] };
    });
  const order = groups.map((g) => g.key);
  const beside: number[] = [];
  for (const { key } of groups) {
    if (listed.has(key)) continue;
    if (unheaded.includes(key) && rows.length > 0) {
      beside.push(key);
      continue;
    }
    const at = rows.findIndex(
      (row) =>
        row.group !== null && order.indexOf(row.group) > order.indexOf(key),
    );
    const row = { chunk: null, group: key, lists: [key] };
    rows.splice(at === -1 ? rows.length : at, 0, row);
  }
  if (hasUngrouped || groups.length === 0) {
    // The ungrouped lines stand beside the first steps, as on the recipe page;
    // with none written yet they get a row of their own.
    if (rows[0]?.chunk) rows[0].lists.push(null);
    else rows.unshift({ chunk: null, group: null, lists: [null] });
  }
  if (beside.length > 0) rows[0].lists.push(...beside);
  return rows;
}
