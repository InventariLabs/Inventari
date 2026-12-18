import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/Input";
import { todayIso } from "@/utils/formatters";

interface RunBatchFieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** The day the goods are made: a batch nobody names is named after it. */
  day: string;
  /** The run was planned with a batch name, which an empty field keeps. */
  named: boolean;
}

/**
 * The batch a closing puts the run's output into, opened on the one the run
 * was planned with. Left empty, the run names it after the day it was made;
 * the line under the field says so, so no batch appears under a name nobody
 * saw.
 */
export function RunBatchField({
  id,
  value,
  onChange,
  day,
  named,
}: RunBatchFieldProps) {
  const { t } = useTranslation("maker");
  const example = `${(day || todayIso()).replaceAll("-", "")}-1`;
  return (
    <div className="space-y-1">
      <Input
        id={id}
        label={t("closing.batch")}
        value={value}
        maxLength={100}
        onChange={(e) => onChange(e.target.value)}
        data-testid={id}
      />
      {value.trim() === "" && !named && (
        <p className="text-xs text-on-muted">
          {t("closing.batchNamedAfterDay", { example })}
        </p>
      )}
    </div>
  );
}
