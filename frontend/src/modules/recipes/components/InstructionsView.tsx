import { useMemo } from "react";
import { Lightbulb } from "lucide-react";
import {
  MarkdownView,
  hasMarkdown,
} from "@/modules/shared/components/MarkdownView";
import { STEP_RE, TIP_RE } from "../constants/instructionPrefixes";

interface InstructionsViewProps {
  text: string;
  /** The recipe page's larger steps, numbered in circles. */
  cookbook?: boolean;
  /** The text is a piece of a longer Markdown one, and reads as such. */
  markdown?: boolean;
}

export interface ParsedBlock {
  type: "step" | "tip" | "text";
  stepNumber?: number;
  title?: string;
  body: string;
}

export function parseInstructions(text: string): ParsedBlock[] {
  const lines = text.split("\n");
  const blocks: ParsedBlock[] = [];
  let current: ParsedBlock | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (current) current.body += "\n";
      continue;
    }

    const stepMatch = trimmed.match(STEP_RE);
    if (stepMatch) {
      if (current) blocks.push(current);
      current = {
        type: "step",
        stepNumber: parseInt(stepMatch[1], 10),
        title: stepMatch[2].trim(),
        body: "",
      };
      continue;
    }

    const tipMatch = trimmed.match(TIP_RE);
    if (tipMatch) {
      if (current) blocks.push(current);
      current = { type: "tip", body: tipMatch[1].trim() };
      continue;
    }

    if (current) {
      current.body += (current.body ? "\n" : "") + trimmed;
    } else {
      current = { type: "text", body: trimmed };
    }
  }
  if (current) blocks.push(current);

  return blocks;
}

export function InstructionsView({
  text,
  cookbook = false,
  markdown = false,
}: InstructionsViewProps) {
  const isMarkdown = useMemo(
    () => markdown || hasMarkdown(text),
    [markdown, text],
  );
  const blocks = useMemo(
    () => (isMarkdown ? [] : parseInstructions(text)),
    [text, isMarkdown],
  );

  if (!text.trim()) return null;

  // Markdown, or text with no numbered steps, reads as written; only the
  // "Step 1:" / "Tip:" layout of a cooking recipe gets the cards below.
  if (isMarkdown || !blocks.some((b) => b.type === "step")) {
    return (
      <MarkdownView
        text={text}
        markdown={markdown}
        numberedSteps={cookbook}
        className={cookbook ? "text-base" : undefined}
      />
    );
  }

  const prose = cookbook ? "text-base" : "text-sm";

  return (
    <div className="space-y-4">
      {blocks.map((block, i) => {
        if (block.type === "step") {
          return (
            <div key={i} className="flex gap-3">
              <div className="flex-shrink-0 w-7 h-7 rounded-full bg-accent-50 border border-accent-200 flex items-center justify-center mt-0.5">
                <span className="text-xs font-medium text-accent-700">
                  {block.stepNumber}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                {block.title && (
                  <h3 className="text-sm font-semibold text-on mb-1">
                    {block.title}
                  </h3>
                )}
                {block.body.trim() && (
                  <p
                    className={`${prose} text-on-secondary leading-relaxed whitespace-pre-wrap`}
                  >
                    {block.body.trim()}
                  </p>
                )}
              </div>
            </div>
          );
        }

        if (block.type === "tip") {
          return (
            <div
              key={i}
              className="ml-10 pl-3 border-l-2 border-amber-300 bg-amber-50 rounded-r-lg py-2 pr-3"
            >
              <p className="text-xs text-on-warning leading-relaxed">
                <Lightbulb
                  size={12}
                  className="inline-block mr-1 text-on-warning align-[-1px]"
                />
                {block.body.trim()}
              </p>
            </div>
          );
        }

        return (
          <p
            key={i}
            className={`${prose} text-on-secondary leading-relaxed whitespace-pre-wrap`}
          >
            {block.body.trim()}
          </p>
        );
      })}
    </div>
  );
}
