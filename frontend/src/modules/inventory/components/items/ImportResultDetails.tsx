import { useTranslation } from "react-i18next";
import type { ItemImportOutcome } from "@/components/import/types";
import { ImportFoundedList } from "@/module-sdk";
import { ImportRowsList } from "./ImportRowsList";
import { GrocyBarcodeJoins } from "./GrocyBarcodeJoins";
import { GrocyLeftBehindList } from "./GrocyLeftBehindList";

interface Props {
  result: ItemImportOutcome;
  /** The result is a move from Grocy's file, not a sheet's rows: what it
   *  skipped was already here from an earlier move, and no row is listed. */
  fromGrocy: boolean;
}

/** What an import did beside its counts: what became of each row, what it
 *  created on the way, what other modules brought from the same file, and
 *  what stayed where it came from — so the reader learns it here and not
 *  from new tiles later. Nothing is shown when there is none of it. */
export function ImportResultDetails({ result, fromGrocy }: Props) {
  const { t } = useTranslation(["items"]);
  const skippedByMove = fromGrocy && result.skipped > 0;
  const anything =
    skippedByMove ||
    result.rows.length > 0 ||
    result.created_locations.length > 0 ||
    result.created_categories.length > 0 ||
    result.created_suppliers.length > 0 ||
    result.joined_by_barcode.length > 0 ||
    result.brought_by_modules.length > 0 ||
    result.left_behind.length > 0;
  if (!anything) return null;
  return (
    <div className="bg-surface p-6 rounded-xl border border-border text-left max-w-md mx-auto space-y-3">
      {skippedByMove && (
        <p className="text-xs text-on">
          {t("items:import.grocyMove.skipped", { count: result.skipped })}
        </p>
      )}
      <ImportRowsList rows={result.rows} />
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
      <ImportFoundedList
        heading={t("items:import.grocyMove.foundedSuppliers", {
          count: result.created_suppliers.length,
        })}
        names={result.created_suppliers}
      />
      <GrocyBarcodeJoins joins={result.joined_by_barcode} />
      {/* What other modules brought from the same file, in their own words
          (the shopping lists, say). */}
      {result.brought_by_modules.map((brought) => (
        <p key={brought.module} className="text-xs text-on">
          {brought.sentence}
        </p>
      ))}
      <GrocyLeftBehindList entries={result.left_behind} />
    </div>
  );
}
