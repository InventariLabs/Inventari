import { useTranslation } from "react-i18next";
import type { ImportMapping } from "@/components/import/types";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { useImportCheck } from "@/modules/inventory/hooks/useImportCheck";

interface Props {
  file: File;
  mapping: ImportMapping;
  countAsOne: boolean;
}

/** In "add" mode, a sheet with any row that finds stock already here says
 *  how many before the quantities are added again. */
export function ImportRepeatWarning({ file, mapping, countAsOne }: Props) {
  const { t } = useTranslation("items");
  const check = useImportCheck({
    file,
    mapping,
    countAsOne,
    enabled: Boolean(mapping.name),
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
  const found = check.data;
  if (!found || found.rows === 0 || found.rows_in_stock === 0) {
    return null;
  }
  return (
    <p role="alert" className="mt-2 text-sm text-amber-700 dark:text-amber-400">
      {t("import.labelMatch.rowsInStock", {
        count: found.rows_in_stock,
        total: found.rows,
      })}
    </p>
  );
}
