/**
 * How a Markdown recipe becomes the cards of cooking mode. The text is cut where
 * the Markdown parser sees a block end, so each piece renders on its own as it
 * does inside the whole.
 */

import { fromMarkdown } from "mdast-util-from-markdown";
import type { ParsedBlock } from "./components/InstructionsView";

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
 * next step, or after the last one when there is none.
 */
export function markdownSteps(text: string): CookingBlock[] {
  const nodes = fromMarkdown(text).children;
  const numbered = nodes.some((n) => n.type === "list" && n.ordered);
  // The recipe form promises "one step per line"; a blank line anywhere means
  // the author groups lines into steps.
  const perLine = !/\n\s*\n/.test(text);
  // A reference link needs its definition in the same piece.
  const definitions = nodes
    .filter((n) => n.type === "definition")
    .map((n) => sourceOf(text, n))
    .join("\n");
  const standalone = (source: string) =>
    source && definitions ? `${source}\n\n${definitions}` : source;

  const steps: CookingBlock[] = [];
  let loose: string[] = [];
  let sectionEnded = false;
  for (const node of nodes) {
    if (node.type === "definition") continue;
    const bodies = stepsIn(text, node, numbered, perLine);
    if (bodies.length > 0) {
      bodies.forEach((body, i) =>
        steps.push({
          type: "step",
          stepNumber: steps.length + 1,
          title: "",
          body,
          lead: i === 0 ? loose.join("\n\n") : "",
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
    else loose.push(sourceOf(text, node));
  }
  if (steps.length === 0) return [];

  const blocks = steps.map((step) => ({
    ...step,
    lead: standalone(step.lead ?? ""),
    body: standalone(step.body),
  }));
  if (loose.length === 0) return blocks;
  return [
    ...blocks,
    { type: "text", body: standalone(loose.join("\n\n")), markdown: true },
  ];
}
