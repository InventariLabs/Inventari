import { useTranslation } from "react-i18next";
import type { ImportMapping } from "@/components/import/types";
import { InlineQueryError } from "@/components/ui/QueryResult";
import type { ImportOverwriteChoices } from "@/lib/api/items";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { useImportCheck } from "@/modules/inventory/hooks/useImportCheck";
import { formatQuantityValue } from "@/utils/formatters";

interface Props {
  file: File;
  mapping: ImportMapping;
  countAsOne: boolean;
  choices: ImportOverwriteChoices;
}

/** In "overwrite" mode, a sheet that changes the stock of anything already
 *  here says what it changes before the import runs. */
export function ImportOverwriteWarning({
  file,
  mapping,
  countAsOne,
  choices,
}: Props) {
  const { t } = useTranslation("items");
  const check = useImportCheck({
    file,
    mapping,
    countAsOne,
    overwrite: choices,
    // Only the quantity column overwrites a number.
    enabled: Boolean(mapping.name && mapping.quantity),
  });
  if (check.error) {
    return (
      <InlineQueryError
        className="mt-2"
        error={check.error}
        onRetry={() => void check.refetch()}
      />
    );
  }
  if (check.isLoading) {
    return (
      <p role="status" className="mt-2 text-sm text-on-muted">
        {t("import.overwriteWarning.checking")}
      </p>
    );
  }
  const found = check.data;
  if (!found?.changed_records) {
    return null;
  }
  const shown = found.changes ?? [];
  const more = found.changed_records - shown.length;
  return (
    <div role="alert" className="mt-2 text-sm text-on-warning">
      <p>
        {t("import.overwriteWarning.title", { count: found.changed_products })}
      </p>
      <ul className="mt-1 space-y-0.5 break-words">
        {shown.map((change, index) => (
          <li key={index}>
            {[change.name, change.location].filter(Boolean).join(", ")}
            {": "}
            <span className="whitespace-nowrap tabular-nums">
              {formatQuantityValue(change.before)}
              {" → "}
              {formatQuantityLocalized(t, change.after, change.unit)}
            </span>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <p className="mt-1">
          {t("import.overwriteWarning.more", { count: more })}
        </p>
      )}
    </div>
  );
}
