import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Bold, Heading, List, ListOrdered } from "lucide-react";

import { Button, FIELD_LABEL_CLASS } from "@/module-sdk";

import {
  TERMS_PROSE,
  keepHeadingsInsidePoints,
  termsNodes,
} from "../lib/terms";

/**
 * Terms edited as they print: a heading, bold, a bulleted list and numbered
 * points, with no marks to type. Pasted and dropped text arrives as plain words.
 *
 * The box keeps its own content while it is typed in; `initial` is read once.
 */
export function TermsEditor({
  label,
  initial,
  onChange,
}: {
  label: string;
  initial: string;
  onChange: (html: string) => void;
}) {
  const { t } = useTranslation("rentals");
  const box = useRef<HTMLDivElement>(null);
  const first = useRef(initial);

  useLayoutEffect(() => {
    box.current?.replaceChildren(termsNodes(first.current));
  }, []);

  function run(command: string, value?: string) {
    box.current?.focus();
    document.execCommand(command, false, value);
    if (box.current) keepHeadingsInsidePoints(box.current);
    onChange(box.current?.innerHTML ?? "");
  }

  const tools = [
    {
      key: "heading",
      label: "terms.tools.heading" as const,
      icon: Heading,
      run: () =>
        run(
          "formatBlock",
          document.queryCommandValue("formatBlock") === "h3" ? "p" : "h3",
        ),
    },
    {
      key: "bold",
      label: "terms.tools.bold" as const,
      icon: Bold,
      run: () => run("bold"),
    },
    {
      key: "bulleted",
      label: "terms.tools.bulleted" as const,
      icon: List,
      run: () => run("insertUnorderedList"),
    },
    {
      key: "numbered",
      label: "terms.tools.numbered" as const,
      icon: ListOrdered,
      run: () => run("insertOrderedList"),
    },
  ] as const;

  return (
    <div className="flex flex-col gap-1.5">
      <span className={FIELD_LABEL_CLASS}>{label}</span>
      <div className="overflow-hidden rounded-lg border border-border focus-within:ring-2 focus-within:ring-primary-500">
        <div
          role="toolbar"
          aria-label={t("terms.toolbar")}
          className="flex flex-wrap gap-1 border-b border-border p-1"
        >
          {tools.map((tool) => (
            <Button
              key={tool.key}
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t(tool.label)}
              title={t(tool.label)}
              // The selection the command acts on must survive the press.
              onMouseDown={(event) => event.preventDefault()}
              onClick={tool.run}
            >
              <tool.icon size={16} aria-hidden="true" />
            </Button>
          ))}
        </div>
        <div
          ref={box}
          role="textbox"
          aria-multiline="true"
          aria-label={label}
          tabIndex={0}
          contentEditable
          suppressContentEditableWarning
          className={`min-h-40 px-3 py-2 max-md:text-base focus:outline-none ${TERMS_PROSE}`}
          onFocus={() =>
            document.execCommand("defaultParagraphSeparator", false, "p")
          }
          onInput={(event) => onChange(event.currentTarget.innerHTML)}
          onPaste={(event) => {
            event.preventDefault();
            document.execCommand(
              "insertText",
              false,
              event.clipboardData.getData("text/plain"),
            );
          }}
          onDrop={(event) => event.preventDefault()}
        />
      </div>
    </div>
  );
}
