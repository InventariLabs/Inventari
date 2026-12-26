import { readsDecimalComma } from "@/utils/formatters";
import { downloadBlob } from "@/utils/helpers";

/**
 * One CSV writer for every screen that offers a download.
 *
 * The file is for a person's spreadsheet, so it follows the reader's language:
 * where that writes a decimal comma, a spreadsheet splits columns on ";".
 * Numbers are the caller's to write with the reader's mark.
 */

export function csvDelimiter(): string {
  return readsDecimalComma() ? ";" : ",";
}

/**
 * Whether a spreadsheet would run the text as a formula. A plain number,
 * "-12,5" included, is data. The backend's `export_hygiene` holds the same
 * rule.
 */
function isFormulaLike(text: string): boolean {
  const stripped = text.trimStart();
  return (
    /^[=+\-@]/.test(stripped) &&
    Number.isNaN(Number(stripped.replace(",", ".")))
  );
}

/**
 * A value as one CSV field, quoted only when it has to be, with inner quotes
 * doubled (RFC 4180). A formula is defused with a leading tab.
 */
export function csvCell(value: unknown): string {
  const raw = String(value ?? "");
  const text = isFormulaLike(raw) ? `\t${raw}` : raw;
  return text.includes(csvDelimiter()) || /["\n]/.test(text)
    ? `"${text.replace(/"/g, '""')}"`
    : text;
}

/** Rows into one CSV document, header row included by the caller. */
export function toCsv(rows: readonly (readonly unknown[])[]): string {
  const delimiter = csvDelimiter();
  return rows.map((row) => row.map(csvCell).join(delimiter)).join("\n");
}

/**
 * Hand the reader a CSV file. The byte-order mark makes Excel read it as UTF-8
 * rather than in the system code page, which breaks accented letters.
 */
export function downloadCsv(content: string, filename: string): void {
  downloadBlob(
    new Blob(["﻿" + content], { type: "text/csv;charset=utf-8;" }),
    filename,
  );
}
