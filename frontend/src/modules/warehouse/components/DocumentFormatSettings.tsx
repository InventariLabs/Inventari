import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import {
  documentTypeShortCode,
  exampleReceiptNumber,
} from "@/modules/warehouse/lib/exampleNumber";
import type {
  LabelledType,
  TypeLabels,
} from "@/modules/warehouse/hooks/useDocumentProfileDraft";

const SEQ_TOKEN_REGEX = /\{SEQ:0*(\d+)d\}/;

interface DocumentFormatSettingsProps {
  numberingFormat: string;
  numberPadding: number;
  /**
   * Saving would change a document type's number prefix, starting its series
   * again at 0001.
   */
  splitsSeries: boolean;
  /** The receipt's own format, which numbers it ahead of `numberingFormat`. */
  receiptSequenceFormat?: string;
  typeLabels: TypeLabels;
  onNumberingFormatChange: (format: string) => void;
  onNumberPaddingChange: (padding: number) => void;
  onTypeLabelChange: (type: LabelledType, label: string) => void;
}

function rewriteSeqToken(format: string, padding: number): string {
  return format.replace(SEQ_TOKEN_REGEX, `{SEQ:0${padding}d}`);
}

function readSeqToken(format: string): number | null {
  const match = SEQ_TOKEN_REGEX.exec(format);
  if (!match) return null;
  return Number.parseInt(match[1], 10);
}

export function DocumentFormatSettings({
  numberingFormat,
  numberPadding,
  splitsSeries,
  receiptSequenceFormat,
  typeLabels,
  onNumberingFormatChange,
  onNumberPaddingChange,
  onTypeLabelChange,
}: DocumentFormatSettingsProps) {
  const { t } = useTranslation("warehouse");

  const handlePaddingChange = (value: string) => {
    const padding = Number.parseInt(value, 10);
    if (Number.isNaN(padding)) return;
    onNumberPaddingChange(padding);
    if (SEQ_TOKEN_REGEX.test(numberingFormat)) {
      onNumberingFormatChange(rewriteSeqToken(numberingFormat, padding));
    }
  };

  const handleFormatChange = (value: string) => {
    onNumberingFormatChange(value);
    const tokenDigits = readSeqToken(value);
    if (tokenDigits !== null && tokenDigits !== numberPadding) {
      onNumberPaddingChange(tokenDigits);
    }
  };

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="field-row grid grid-cols-1 md:grid-cols-3 gap-4">
        <Input
          label={t("profile.numberingFormat")}
          value={numberingFormat}
          onChange={(e) => handleFormatChange(e.target.value)}
          placeholder="{TYPE}/{YEAR}/{SEQ:03d}"
          className="font-mono text-xs"
        />
        <p className="text-xs text-on-secondary -mt-2 md:col-span-3">
          {t("profile.numberingFormatHint", {
            // Written from the draft, so the example follows every keystroke.
            example: exampleReceiptNumber({
              numberingFormat,
              numberPadding,
              receiptLabel: typeLabels.IN,
              receiptSequenceFormat,
            }),
          })}
        </p>

        <NativeSelect
          label={t("profile.numberPadding")}
          value={String(numberPadding)}
          onChange={(e) => handlePaddingChange(e.target.value)}
        >
          {[3, 4, 5, 6].map((n) => (
            <option key={n} value={n}>
              {t("profile.numberPaddingDigits", { count: n })}
            </option>
          ))}
        </NativeSelect>
      </div>

      <p className="text-xs text-on-secondary">
        {t("profile.numberPaddingSharedHint")}
      </p>

      <div className="space-y-4">
        <p className="text-xs font-medium uppercase text-on-secondary tracking-wide max-md:normal-case max-md:tracking-normal">
          {t("profile.typeLabels")}
        </p>
        <div className="field-row grid grid-cols-2 md:grid-cols-3 gap-4">
          <Input
            label={t("profile.typeLabelFor", { type: t("types.IN") })}
            value={typeLabels.IN}
            onChange={(e) => onTypeLabelChange("IN", e.target.value)}
            placeholder={documentTypeShortCode("IN")}
          />
          <Input
            label={t("profile.typeLabelFor", { type: t("types.OUT") })}
            value={typeLabels.OUT}
            onChange={(e) => onTypeLabelChange("OUT", e.target.value)}
            placeholder={documentTypeShortCode("OUT")}
          />
          <Input
            label={t("profile.typeLabelFor", { type: t("types.INT") })}
            value={typeLabels.INT}
            onChange={(e) => onTypeLabelChange("INT", e.target.value)}
            placeholder={documentTypeShortCode("INT")}
          />
          <Input
            label={t("profile.typeLabelFor", { type: t("types.INTERNAL_IN") })}
            value={typeLabels.INTERNAL_IN}
            onChange={(e) => onTypeLabelChange("INTERNAL_IN", e.target.value)}
            placeholder={documentTypeShortCode("INTERNAL_IN")}
          />
          <Input
            label={t("profile.typeLabelFor", { type: t("types.INTERNAL_OUT") })}
            value={typeLabels.INTERNAL_OUT}
            onChange={(e) => onTypeLabelChange("INTERNAL_OUT", e.target.value)}
            placeholder={documentTypeShortCode("INTERNAL_OUT")}
          />
          <Input
            label={t("profile.typeLabelFor", { type: t("types.CORRECTION") })}
            value={typeLabels.CORRECTION}
            onChange={(e) => onTypeLabelChange("CORRECTION", e.target.value)}
            placeholder={documentTypeShortCode("CORRECTION")}
          />
          <Input
            label={t("profile.typeLabelFor", { type: t("types.SCRAP") })}
            value={typeLabels.SCRAP}
            onChange={(e) => onTypeLabelChange("SCRAP", e.target.value)}
            placeholder={documentTypeShortCode("SCRAP")}
          />
          <Input
            label={t("profile.typeLabelFor", { type: t("types.ADJUSTMENT") })}
            value={typeLabels.ADJUSTMENT}
            onChange={(e) => onTypeLabelChange("ADJUSTMENT", e.target.value)}
            placeholder={documentTypeShortCode("ADJUSTMENT")}
          />
        </div>
      </div>
      {splitsSeries && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-on-warning"
        >
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <p>{t("profile.numberingSeriesWarning")}</p>
        </div>
      )}
    </div>
  );
}
