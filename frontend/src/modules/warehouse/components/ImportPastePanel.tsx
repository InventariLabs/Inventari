import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Textarea";
import { ClipboardPaste, Loader2 } from "lucide-react";

interface ImportPastePanelProps {
  text: string;
  onTextChange: (text: string) => void;
  onParse: (text: string) => Promise<void>;
  isParsing: boolean;
}

export function ImportPastePanel({
  text,
  onTextChange,
  onParse,
  isParsing,
}: ImportPastePanelProps) {
  const { t } = useTranslation("warehouse");
  const handleParse = async () => {
    if (!text.trim()) return;
    await onParse(text);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 text-sm text-on-secondary">
        <ClipboardPaste size={16} className="mt-0.5 shrink-0" />
        <span>{t("import.pasteHint")}</span>
      </div>
      <Textarea
        className="w-full h-48 p-3 border border-border rounded-lg font-mono text-xs resize-y focus:outline-none focus:ring-2 focus:ring-ring"
        placeholder={t("import.pastePlaceholder")}
        value={text}
        onChange={(e) => onTextChange(e.target.value)}
        spellCheck={false}
        aria-label={t("import.pasteTab")}
      />
      <div className="flex justify-end">
        <Button onClick={handleParse} disabled={!text.trim() || isParsing}>
          {isParsing ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <ClipboardPaste size={16} />
          )}
          {isParsing ? t("import.parsing") : t("import.parse")}
        </Button>
      </div>
    </div>
  );
}
