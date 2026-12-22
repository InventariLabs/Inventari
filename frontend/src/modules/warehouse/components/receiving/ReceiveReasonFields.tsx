import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { DISCREPANCY_CODE_LABEL_KEYS } from "@/modules/warehouse/discrepancyCodes";
import type { DocumentDiscrepancyCode } from "@/modules/warehouse/types";

interface Props {
  label: string;
  choices: readonly DocumentDiscrepancyCode[];
  code: string;
  /** The reason is for goods held back, not only for a gap in the count. */
  holds: boolean;
  note: string;
  noteError?: string;
  onCodeChange: (code: string) => void;
  onNoteChange: (note: string) => void;
}

/** Why a line differs from its figure, or why part of it is held back. */
export default function ReceiveReasonFields({
  label,
  choices,
  code,
  holds,
  note,
  noteError,
  onCodeChange,
  onNoteChange,
}: Props) {
  const { t } = useTranslation("warehouse");
  return (
    <>
      <NativeSelect
        label={label}
        value={code}
        onChange={(event) => onCodeChange(event.target.value)}
      >
        {choices.map((choice) => (
          <option key={choice} value={choice}>
            {t(DISCREPANCY_CODE_LABEL_KEYS[choice])}
          </option>
        ))}
      </NativeSelect>
      {/* Damage and Quality hold are both a reason for a gap and the reason
          goods in quarantine are in it. With nothing held they only explain
          the gap, and saying so keeps the worker from reading the code as a
          decision about the goods that did arrive. */}
      {!holds && (code === "DAMAGE" || code === "QUALITY_HOLD") && (
        <p className="text-xs text-on-muted">
          {t("receiving.short.quarantineCodeHint")}
        </p>
      )}
      {code === "OTHER" && (
        <Input
          label={t("receiving.short.note")}
          value={note}
          error={noteError}
          onChange={(event) => onNoteChange(event.target.value)}
          placeholder={t("receiving.short.notePlaceholder")}
          data-testid="short-receive-note"
        />
      )}
    </>
  );
}
