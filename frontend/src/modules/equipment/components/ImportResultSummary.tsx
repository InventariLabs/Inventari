import { useTranslation } from "react-i18next";
import { AlertCircle, AlertTriangle, Check, Info } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { ImportFoundedList, RefusedRows } from "@/module-sdk";
import type { ImportExecuteResult } from "@/modules/equipment/api/equipment";

/**
 * The headline of a finished import, and the rows it refused.
 *
 * It read "Import complete" under a green check whatever happened, so a sheet
 * whose every row was refused announced success above "Imported: 0, Failed: 3".
 * A run that wrote nothing now says so — as a failure when rows were refused,
 * plainly when every row was skipped as a duplicate. A run that wrote some
 * rows and refused others says "with errors" rather than "complete" above a
 * red box, and a skipped duplicate is named by its serial number.
 */
export function ImportResultSummary({
  result,
}: {
  result: ImportExecuteResult;
}) {
  const { t } = useTranslation(["equipment", "items"]);
  const skipped = result.skipped ?? 0;
  const updated = result.updated ?? 0;
  const wroteNothing = result.imported === 0 && updated === 0;
  const refused = wroteNothing && result.failed > 0;
  const partial = !wroteNothing && result.failed > 0;
  const serials = result.skipped_serials;
  // One row can carry several faults since the import names all of them, and
  // the note under the list counts rows, not reasons.
  const refusedRowsShown = new Set(result.errors.map((err) => err.row)).size;

  return (
    <>
      <Card className="p-4">
        <div className="flex items-center gap-3">
          {refused ? (
            <AlertCircle size={20} className="text-red-500" aria-hidden />
          ) : wroteNothing ? (
            <Info size={20} className="text-on-muted" aria-hidden />
          ) : partial ? (
            <AlertTriangle size={20} className="text-amber-500" aria-hidden />
          ) : (
            <Check size={20} className="text-success-500" aria-hidden />
          )}
          <div>
            <div className="text-sm font-medium text-on">
              {wroteNothing
                ? t("import.nothingImported")
                : partial
                  ? t("import.completeWithErrors")
                  : t("import.complete")}
            </div>
            <div className="text-xs text-on-muted">
              {t("import.result", {
                imported: result.imported,
                failed: result.failed,
              })}
            </div>
            {skipped > 0 || updated > 0 ? (
              <div className="text-xs text-on-muted">
                {t("import.resultExtras", { skipped, updated })}
              </div>
            ) : null}
            {serials.length > 0 ? (
              <div className="text-xs text-on-muted break-words">
                {t("import.skippedSerials", {
                  serials:
                    serials.join(", ") +
                    (skipped > serials.length ? ", …" : ""),
                })}
              </div>
            ) : null}
          </div>
        </div>
      </Card>

      {(result.created_locations.length > 0 ||
        result.created_categories.length > 0) && (
        <Card className="p-4 space-y-3 sm:max-h-40 sm:overflow-y-auto">
          <ImportFoundedList
            heading={t("items:import.foundedLocations", {
              count: result.created_locations.length,
            })}
            names={result.created_locations}
          />
          <ImportFoundedList
            heading={t("items:import.foundedCategories", {
              count: result.created_categories.length,
            })}
            names={result.created_categories}
          />
        </Card>
      )}

      {result.errors.length > 0 && (
        <Card className="p-4 bg-red-50 border-red-200">
          <div className="flex items-start gap-2 mb-2">
            <AlertCircle size={14} className="text-red-500 mt-0.5" />
            <span className="text-sm font-medium text-red-700">
              {t("import.errors")}
            </span>
          </div>
          <p className="text-xs text-on-muted mb-2">
            {t("common:import.rowsCountedNote")}
          </p>
          {/* No second scroller on a phone: the dialog already scrolls, and a
              list capped inside it trapped the thumb between two areas. */}
          <div className="space-y-1 sm:max-h-40 sm:overflow-y-auto">
            {result.errors.map((err, i) => (
              <div key={i} className="text-xs text-red-600">
                {t("import.error_row", { row: err.row, error: err.error })}
              </div>
            ))}
          </div>
          <div className="mt-3">
            <RefusedRows
              failed={result.failed}
              shown={refusedRowsShown}
              file={result.refused_file}
            />
          </div>
        </Card>
      )}
    </>
  );
}
