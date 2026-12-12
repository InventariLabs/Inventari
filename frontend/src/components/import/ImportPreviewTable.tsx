import { TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ImportMapping, MappingField } from "./types";

interface ImportPreviewTableProps {
  /** The first rows of the source, a date-shaped column written as the day
   *  it will be stored. Shown for a field that stores a date. */
  rows: Record<string, unknown>[];
  /** The same rows as the file writes them, shown for every other field. */
  rowsAsWritten?: Record<string, unknown>[];
  /** The fields the mapping step offers, in the order it offers them. */
  fields: MappingField[];
  /** Which sheet column feeds which field. */
  mapping: ImportMapping;
  /** Per sheet column, the rows whose cell is not a number. Marked under a
   *  field that takes one. */
  notNumbers?: Record<string, number[]>;
}

/** What the mapping actually reads, on the rows the reader can see.
 *
 * An importer that asks for a mapping and shows no data leaves a sheet with
 * a shifted header row, or one pandas split on the wrong delimiter, looking
 * correctly mapped; the mismatch would only turn up after the rows had been
 * written. The columns are the mapped fields rather than
 * the file's own, because the question this answers is not "what is in the
 * file" but "is *this* the column I just called Quantity".
 *
 * Each field shows the reading its import takes: a date field the day it
 * will be stored, every other field the text as written — a batch or a
 * serial number that reads like a date is not turned into one on screen.
 *
 * Rows are numbered as the refusals are: data rows from 1, the header not
 * counted, so "row 3" names the same row on both screens.
 */
export function ImportPreviewTable({
  rows,
  rowsAsWritten = rows,
  fields,
  mapping,
  notNumbers = {},
}: ImportPreviewTableProps) {
  const { t } = useTranslation(["common"]);
  const mapped = fields.filter((field) => mapping[field.key]);
  if (rows.length === 0 || mapped.length === 0) return null;

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-on-muted uppercase tracking-widest">
        {t("common:import.previewTitle")}
      </h3>
      <div className="border border-border rounded-xl overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-surface-raised">
            <tr>
              <th scope="col" className="px-2 py-1.5 text-left font-medium">
                #
              </th>
              {mapped.map((field) => (
                <th
                  key={field.key}
                  scope="col"
                  className="px-2 py-1.5 text-left font-medium whitespace-nowrap"
                >
                  {field.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index} className="border-t border-border">
                <td className="px-2 py-1.5 text-on-muted">{index + 1}</td>
                {mapped.map((field) => {
                  const source = field.date
                    ? row
                    : (rowsAsWritten[index] ?? row);
                  const unreadable =
                    field.number &&
                    notNumbers[mapping[field.key]]?.includes(index);
                  return (
                    <td key={field.key} className="px-2 py-1.5 text-on">
                      {String(source[mapping[field.key]] ?? "")}
                      {unreadable && (
                        <span className="flex items-center gap-1 whitespace-nowrap font-medium text-amber-700 dark:text-amber-400">
                          <TriangleAlert size={12} aria-hidden="true" />
                          {t("common:import.notANumber")}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-on-muted">{t("common:import.previewHint")}</p>
    </div>
  );
}
