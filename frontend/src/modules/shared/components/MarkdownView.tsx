import ReactMarkdown, { type Components } from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import { cn } from "@/lib/utils";

interface MarkdownViewProps {
  text: string;
  className?: string;
  /** Renders as Markdown whatever this piece alone looks like: it is cut from a
   * longer Markdown text. */
  markdown?: boolean;
  /** Draws the numbers of a numbered list in circles, as steps to follow. */
  numberedSteps?: boolean;
}

/** Detects whether the text uses markdown formatting */
const MD_HINT_RE =
  /(?:^#{1,6}\s|[*_]{1,2}\S|\n-\s|\n\d+\.\s|\[.+?\]\(.+?\)|^>\s)/m;

export function hasMarkdown(text: string): boolean {
  return MD_HINT_RE.test(text);
}

/** A numbered list whose numbers can be drawn: the counter starts where the
 * list does. */
const STEP_LIST: Components = {
  ol: ({ node: _node, start, ...props }) => (
    <ol
      {...props}
      start={start}
      style={{ counterReset: `step ${(start ?? 1) - 1}` }}
    />
  ),
};

const STEP_CLASSES =
  "[&_ol]:list-none [&_ol]:pl-0 [&_ol>li]:relative [&_ol>li]:min-h-7 [&_ol>li]:pl-10 [&_ol>li]:mb-3 [&_ol>li]:[counter-increment:step] [&_ol>li]:before:absolute [&_ol>li]:before:left-0 [&_ol>li]:before:top-0 [&_ol>li]:before:flex [&_ol>li]:before:size-7 [&_ol>li]:before:items-center [&_ol>li]:before:justify-center [&_ol>li]:before:rounded-full [&_ol>li]:before:bg-accent-50 [&_ol>li]:before:text-xs [&_ol>li]:before:font-semibold [&_ol>li]:before:text-accent-700 [&_ol>li]:before:content-[counter(step)]";

/**
 * Text shown to read: Markdown rendered, anything else as typed.
 *
 * Text with no Markdown in it is not rendered, because that would run its
 * single line breaks together. The rendered path goes through
 * `rehype-sanitize`, so HTML in the text never becomes markup.
 */
export function MarkdownView({
  text,
  className,
  numberedSteps = false,
  markdown = false,
}: MarkdownViewProps) {
  if (!text.trim()) return null;

  if (markdown || hasMarkdown(text)) {
    return (
      <div
        className={cn(
          "max-w-none text-sm text-on-secondary leading-relaxed [&_h1]:text-base [&_h1]:font-medium [&_h1]:mt-4 [&_h1]:mb-2 [&_h2]:text-sm [&_h2]:font-medium [&_h2]:mt-3 [&_h2]:mb-1.5 [&_h3]:text-sm [&_h3]:font-medium [&_h3]:mt-2 [&_h3]:mb-1 [&_p]:mb-2 [&_ul]:pl-5 [&_ul]:list-disc [&_ul]:mb-2 [&_ol]:pl-5 [&_ol]:list-decimal [&_ol]:mb-2 [&_li]:mb-0.5 [&_strong]:font-medium [&_em]:italic [&_blockquote]:border-l-2 [&_blockquote]:border-amber-300 [&_blockquote]:bg-amber-50 [&_blockquote]:italic [&_blockquote]:text-on-warning [&_blockquote]:text-xs [&_blockquote]:pl-3 [&_blockquote]:py-2 [&_blockquote]:my-2 [&_blockquote]:rounded-r-lg [&_a]:text-on-primary [&_a]:underline [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
          numberedSteps && STEP_CLASSES,
          className,
        )}
      >
        <ReactMarkdown
          rehypePlugins={[rehypeSanitize]}
          components={numberedSteps ? STEP_LIST : undefined}
        >
          {text}
        </ReactMarkdown>
      </div>
    );
  }

  return (
    <p
      className={cn(
        "text-sm text-on-secondary whitespace-pre-wrap leading-relaxed",
        className,
      )}
    >
      {text}
    </p>
  );
}
