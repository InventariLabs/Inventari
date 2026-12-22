import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import type { ItemImportOutcome } from "@/components/import/types";

type Row = ItemImportOutcome["rows"][number];

/** Matched rows first: they are the ones a reader may not expect. */
const OUTCOMES = ["joined", "updated", "skipped", "added"] as const;

/** How many rows of one outcome show before the reader asks for the rest. */
const SHOWN = 10;

/** Every row of a sheet that was not refused, under what became of it, with
 *  the product it was matched to and what of the row matched it. */
export function ImportRowsList({ rows }: { rows: Row[] }) {
  const { t } = useTranslation(["items", "common"]);
  if (rows.length === 0) return null;
  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm font-medium text-on">
          {t("items:import.rows.title")}
        </p>
        <p className="text-xs text-on-muted">
          {t("common:import.rowsCountedNote")}
        </p>
      </div>
      {OUTCOMES.map((outcome) => (
        <RowsOfOneOutcome
          key={outcome}
          // i18n-keys: joined | updated | skipped | added
          heading={t(`items:import.rows.outcome.${outcome}`)}
          rows={rows.filter((row) => row.outcome === outcome)}
        />
      ))}
    </div>
  );
}

function RowsOfOneOutcome({ heading, rows }: { heading: string; rows: Row[] }) {
  const { t } = useTranslation(["common"]);
  const [showAll, setShowAll] = useState(false);
  if (rows.length === 0) return null;
  const shown = showAll ? rows : rows.slice(0, SHOWN);
  return (
    <div>
      <p className="text-xs font-medium text-on-muted mb-1">
        {heading} ({rows.length})
      </p>
      <ul className="text-xs text-on space-y-1">
        {shown.map((row) => (
          <li key={row.row} className="flex items-start gap-2">
            <span className="font-medium shrink-0">#{row.row}:</span>
            <div className="min-w-0 break-words">
              <p>{row.name}</p>
              <RowReason row={row} />
            </div>
          </li>
        ))}
      </ul>
      {shown.length < rows.length && (
        <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>
          {t("common:actions.showAll")} ({rows.length})
        </Button>
      )}
    </div>
  );
}

/** Why the row ended where it did; a row that made a new product, or went under a product of
 *  its own name that the sheet made, has none. */
function RowReason({ row }: { row: Row }) {
  const { t } = useTranslation(["items"]);
  const { name, product, matched_by, added_because, outcome } = row;
  if (!matched_by || !product) return null;
  const sentences = [
    // i18n-keys: record_id | label_code | sku | barcode | name
    t(`items:import.rows.matchedBy.${matched_by}`, { product }),
    // i18n-keys: new_location | records_written
    added_because ? t(`items:import.rows.because.${added_because}`) : null,
    (outcome === "joined" || outcome === "added") && name !== product
      ? t("items:import.rows.nameNotUsed", { product })
      : null,
    outcome === "updated" && name !== product
      ? t("items:import.rows.renamed", { name })
      : null,
  ].filter(Boolean);
  return <p className="text-on-secondary">{sentences.join(" ")}</p>;
}
