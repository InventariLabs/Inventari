/**
 * How a Markdown recipe becomes the cards of cooking mode. The text is cut where
 * the Markdown parser sees a block end, so each piece renders on its own as it
 * does inside the whole.
 */

import { fromMarkdown } from "mdast-util-from-markdown";
import type { ParsedBlock } from "./components/InstructionsView";
import { isNotesTitle } from "./constants/instructionPrefixes";

/** A step of cooking mode, or (`type: "text"`) what follows the last one. */
export interface CookingBlock extends ParsedBlock {
  /** Headings and other text of the recipe that stand above the step. */
  lead?: string;
  /** The text is cut from a Markdown recipe and is rendered as such. */
  markdown?: boolean;
}

type Node = ReturnType<typeof fromMarkdown>["children"][number];
type ListItem = Extract<Node, { type: "list" }>["children"][number];

function sourceOf(text: string, node: Node): string {
  return text.slice(node.position!.start.offset, node.position!.end.offset);
}

/** A list item without its marker, its later lines moved left to match. */
function itemBody(text: string, item: ListItem): string {
  const first = item.children[0];
  if (!first) return "";
  const indent = first.position!.start.column - 1;
  return text
    .slice(first.position!.start.offset, item.position!.end.offset)
    .split("\n")
    .map((line, i) => {
      if (i === 0) return line;
      const leading = line.length - line.trimStart().length;
      return line.slice(Math.min(indent, leading));
    })
    .join("\n");
}

function wordsOf(node: object): string {
  if ("value" in node) return String(node.value);
  if (!("children" in node)) return "";
  return (node.children as object[]).map(wordsOf).join("");
}

/** The title a block opens a section with: a heading, or a paragraph's first
 * line when it is all bold or ends with a colon. */
function titleOf(node: Node): string | null {
  if (node.type === "heading") return wordsOf(node);
  if (node.type !== "paragraph") return null;
  const line = wordsOf(node).split("\n")[0].trim();
  const first = node.children[0];
  const bold = first.type === "strong" && wordsOf(first).trim() === line;
  return bold || line.endsWith(":") ? line : null;
}

/**
 * The blocks of the sections whose title names notes. Such a section runs to
 * the next heading that is not below its own; one titled by a paragraph has no
 * level, so any heading, title or rule ends it.
 */
function notesIn(nodes: Node[]): Set<Node> {
  const notes = new Set<Node>();
  let level: number | null = null;
  for (const node of nodes) {
    const title = titleOf(node);
    const depth = node.type === "heading" ? node.depth : Infinity;
    const boundary = title !== null || node.type === "thematicBreak";
    if (level !== null && boundary && depth <= level) level = null;
    if (level === null && title !== null && isNotesTitle(title)) level = depth;
    if (level !== null) notes.add(node);
  }
  return notes;
}

/** Whether a blank line parts the text anywhere outside the notes. */
function hasBlankLine(text: string, nodes: Node[], notes: Set<Node>): boolean {
  return nodes.some((node, i) => {
    if (notes.has(node)) return false;
    const next = nodes[i + 1];
    const end =
      next && !notes.has(next) ? next.position!.start : node.position!.end;
    return /\n\s*\n/.test(text.slice(node.position!.start.offset, end.offset));
  });
}

/**
 * The steps a block holds, or none when it only accompanies steps. A numbered
 * list's items are the steps wherever there is one; otherwise paragraphs and
 * list items are.
 */
function stepsIn(
  text: string,
  node: Node,
  numbered: boolean,
  perLine: boolean,
): string[] {
  if (node.type === "list" && (node.ordered || !numbered)) {
    return node.children.map((item) => itemBody(text, item)).filter(Boolean);
  }
  if (numbered || node.type !== "paragraph") return [];
  const source = sourceOf(text, node);
  if (!perLine) return [source];
  return source
    .split("\n")
    .map((line) => line.trim().replace(/\\$/, ""))
    .filter(Boolean);
}

/**
 * A heading or a rule ends the step before it: what follows stands above the
 * next step, or after the last one when there is none. A section of notes is
 * never part of a step's card, wherever it stands: it comes after the steps.
 */
function cutSteps(
  text: string,
  nodes: Node[],
  notes: Set<Node>,
): CookingBlock[] {
  const numbered = nodes.some(
    (n) => n.type === "list" && n.ordered && !notes.has(n),
  );
  // The recipe form promises "one step per line"; a blank line anywhere means
  // the author groups lines into steps.
  const perLine = !hasBlankLine(text, nodes, notes);
  const join = (some: Node[]) =>
    some.map((n) => sourceOf(text, n)).join("\n\n");

  const steps: CookingBlock[] = [];
  let loose: Node[] = [];
  let sectionEnded = false;
  for (const node of nodes) {
    if (notes.has(node)) {
      sectionEnded = true;
      continue;
    }
    const bodies = stepsIn(text, node, numbered, perLine);
    if (bodies.length > 0) {
      bodies.forEach((body, i) =>
        steps.push({
          type: "step",
          stepNumber: steps.length + 1,
          title: "",
          body,
          lead: i === 0 ? join(loose) : "",
          markdown: true,
        }),
      );
      loose = [];
      sectionEnded = false;
      continue;
    }
    if (node.type === "heading" || node.type === "thematicBreak") {
      sectionEnded = true;
    }
    const last = steps.at(-1);
    if (last && !sectionEnded) last.body += `\n\n${sourceOf(text, node)}`;
    else loose.push(node);
  }
  if (steps.length === 0) return [];

  const rest = nodes.filter((n) => notes.has(n) || loose.includes(n));
  if (rest.length === 0) return steps;
  return [...steps, { type: "text", body: join(rest), markdown: true }];
}

export function markdownSteps(text: string): CookingBlock[] {
  const all = fromMarkdown(text).children;
  // A reference link needs its definition in the same piece.
  const definitions = all
    .filter((n) => n.type === "definition")
    .map((n) => sourceOf(text, n))
    .join("\n");
  const standalone = (source: string) =>
    source && definitions ? `${source}\n\n${definitions}` : source;

  const nodes = all.filter((n) => n.type !== "definition");
  let blocks = cutSteps(text, nodes, notesIn(nodes));
  // A recipe that is nothing but notes is still cooked from.
  if (blocks.length === 0) blocks = cutSteps(text, nodes, new Set());
  return blocks.map((block) => ({
    ...block,
    lead: standalone(block.lead ?? ""),
    body: standalone(block.body),
  }));
}
