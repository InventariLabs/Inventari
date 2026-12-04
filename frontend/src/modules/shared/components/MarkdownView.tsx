import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import { cn } from "@/lib/utils";

interface MarkdownViewProps {
  text: string;
  className?: string;
}

/** Detects whether the text uses markdown formatting */
const MD_HINT_RE =
  /(?:^#{1,6}\s|[*_]{1,2}\S|\n-\s|\n\d+\.\s|\[.+?\]\(.+?\)|^>\s)/m;

export function hasMarkdown(text: string): boolean {
  return MD_HINT_RE.test(text);
}

/**
 * Text someone wrote, shown to read: Markdown rendered (headings, bold,
 * italic, lists, quotes, links), anything else as typed.
 *
 * Text with no Markdown in it keeps its line breaks — rendered as Markdown,
 * the single newlines of a plainly typed text would run its lines together.
 * The rendered path goes through `rehype-sanitize`, so HTML in the text
 * never becomes markup.
 */
export function MarkdownView({ text, className }: MarkdownViewProps) {
  if (!text.trim()) return null;

  if (hasMarkdown(text)) {
    return (
      <div
        className={cn(
          "max-w-none text-sm text-on-secondary leading-relaxed [&_h1]:text-base [&_h1]:font-medium [&_h1]:mt-4 [&_h1]:mb-2 [&_h2]:text-sm [&_h2]:font-medium [&_h2]:mt-3 [&_h2]:mb-1.5 [&_h3]:text-sm [&_h3]:font-medium [&_h3]:mt-2 [&_h3]:mb-1 [&_p]:mb-2 [&_ul]:pl-5 [&_ul]:list-disc [&_ul]:mb-2 [&_ol]:pl-5 [&_ol]:list-decimal [&_ol]:mb-2 [&_li]:mb-0.5 [&_strong]:font-medium [&_em]:italic [&_blockquote]:border-l-2 [&_blockquote]:border-amber-300 [&_blockquote]:bg-amber-50 [&_blockquote]:italic [&_blockquote]:text-on-warning [&_blockquote]:text-xs [&_blockquote]:pl-3 [&_blockquote]:py-2 [&_blockquote]:my-2 [&_blockquote]:rounded-r-lg [&_a]:text-on-primary [&_a]:underline [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
          className,
        )}
      >
        <ReactMarkdown rehypePlugins={[rehypeSanitize]}>{text}</ReactMarkdown>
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
