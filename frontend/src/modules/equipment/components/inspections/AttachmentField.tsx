import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Paperclip, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { FIELD_LABEL_CLASS } from "@/components/ui/fieldLabel";
import { ATTACHMENT_FILE_ACCEPT } from "@/module-sdk";
import { formatBytes } from "@/utils/formatters";

/** The one file that goes with a record: a report or a photo of it. */
export function AttachmentField({
  file,
  onChange,
}: {
  file: File | null;
  onChange: (file: File | null) => void;
}) {
  const { t } = useTranslation("equipment");
  const input = useRef<HTMLInputElement>(null);

  return (
    <div className="space-y-1.5">
      <p className={FIELD_LABEL_CLASS}>{t("inspections.attachment")}</p>
      <input
        ref={input}
        type="file"
        className="hidden"
        data-testid="inspection-file"
        accept={ATTACHMENT_FILE_ACCEPT}
        onChange={(e) => {
          onChange(e.target.files?.[0] ?? null);
          // The same file picked again after being removed still counts.
          e.target.value = "";
        }}
      />
      {file ? (
        <div className="flex items-center gap-2 rounded-lg bg-surface-raised px-3 py-1">
          <Paperclip size={16} className="shrink-0 text-on-muted" />
          <span className="min-w-0 flex-1 truncate text-sm text-on">
            {file.name}
          </span>
          <span className="shrink-0 text-xs text-on-secondary tabular-nums">
            {formatBytes(file.size)}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onChange(null)}
            aria-label={t("inspections.remove_file", { name: file.name })}
            className="shrink-0 text-on-muted"
          >
            <X size={16} />
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          leftIcon={<Paperclip size={16} />}
          onClick={() => input.current?.click()}
          className="w-full border-dashed"
        >
          {t("inspections.add_file")}
        </Button>
      )}
    </div>
  );
}
