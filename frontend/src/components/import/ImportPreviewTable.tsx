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

/**
 * What the mapping reads from the rows, so a shifted header or wrong delimiter
 * shows before anything is written. Columns are the mapped fields. Date fields
 * show the stored day, others the text as written. Rows are numbered as in
 * refusals: data rows from 1.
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
