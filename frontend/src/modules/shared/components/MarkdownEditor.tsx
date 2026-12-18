import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Textarea, type TextareaProps } from "@/components/ui/Textarea";
import { cn } from "@/lib/utils";
import { MarkdownToolbar } from "./MarkdownToolbar";
import { MarkdownView } from "./MarkdownView";

interface MarkdownEditorProps extends Omit<
  TextareaProps,
  "value" | "onChange" | "label" | "className" | "wrapperClassName"
> {
  value: string;
  onChange: (value: string) => void;
  /** Shown above the toolbar, and the field's name when no `aria-label` is given. */
  label?: string;
  /** A line under the field on how to write in it. */
  helper?: string;
  /** Classes for the whole editor: toolbar, field and helper. */
  className?: string;
}

/**
 * A text field for instructions written in Markdown, with a toolbar that puts
 * the markers in (bold, italic, heading, lists) and a preview rendered the
 * way the text is shown to read.
 *
 * `rows` is the height it opens at; the field grows with its text from there
 * up to most of the screen, then scrolls, so a long instruction is read
 * whole while it is written.
 */
export function MarkdownEditor({
  value,
  onChange,
  label,
  helper,
  className,
  rows = 8,
  "aria-label": ariaLabel,
  ...textareaProps
}: MarkdownEditorProps) {
  const { t } = useTranslation("common");
  const [mdPreview, setMdPreview] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    // Back to the height `rows` gives, then out to the text. A field that is
    // not laid out (a closed tab) measures 0 and keeps its rows.
    el.style.height = "";
    if (el.scrollHeight > el.clientHeight) {
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    }
  }, [value, mdPreview]);

  function applyMarkdown(prefix: string, suffix: string, placeholder: string) {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const sel = el.value.slice(start, end) || placeholder;
    const next =
      el.value.slice(0, start) + prefix + sel + suffix + el.value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(
        start + prefix.length,
        start + prefix.length + sel.length,
      );
    });
  }

  function applyLinePrefix(linePrefix: string) {
    const el = textareaRef.current;
    if (!el) return;
    const pos = el.selectionStart;
    const lineStart = el.value.lastIndexOf("\n", pos - 1) + 1;
    const next =
      el.value.slice(0, lineStart) + linePrefix + el.value.slice(lineStart);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos + linePrefix.length, pos + linePrefix.length);
    });
  }

  return (
    <div className={cn("min-w-0", className)}>
      {label && (
        <p className="block text-sm font-medium text-on-secondary mb-1">
          {label}
        </p>
      )}
      <MarkdownToolbar
        attached
        mdPreview={mdPreview}
        onTogglePreview={() => setMdPreview((v) => !v)}
        onBold={() => applyMarkdown("**", "**", t("markdown.placeholderText"))}
        onItalic={() => applyMarkdown("*", "*", t("markdown.placeholderText"))}
        onHeading={() => applyLinePrefix("## ")}
        onBulletList={() => applyLinePrefix("- ")}
        onOrderedList={() => applyLinePrefix("1. ")}
      />
      {mdPreview ? (
        <div className="min-h-24 rounded-b-xl border border-border px-3 py-2.5">
          {value.trim() ? (
            <MarkdownView text={value} />
          ) : (
            <p className="text-sm text-on-muted italic">
              {t("markdown.empty")}
            </p>
          )}
        </div>
      ) : (
        <Textarea
          {...textareaProps}
          ref={textareaRef}
          aria-label={ariaLabel ?? label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={rows}
          className="min-h-0 max-h-[70vh] w-full rounded-t-none rounded-b-xl border border-border bg-surface-card px-3 py-2.5 text-sm text-on placeholder:text-on-muted focus:outline-none focus:ring-2 focus:ring-primary-500 resize-y"
        />
      )}
      {helper && <p className="text-xs text-on-muted mt-1.5">{helper}</p>}
    </div>
  );
}
