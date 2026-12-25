import { readsDecimalComma } from "@/utils/formatters";
import { downloadBlob } from "@/utils/helpers";

/**
 * One CSV writer for every screen that offers a download.
 *
 * The escaping rule was written out three times — documents, the audit log,
 * the stock-take report — and the anchor dance that saves the file three
 * more, next to the `downloadBlob` that has always done it. They had
 * already stopped agreeing: two wrote the byte-order mark that makes a
 * spreadsheet read UTF-8 names, the third did not, so exported audit
 * entries arrived with mangled accents.
 *
 * The files are for a person's spreadsheet, so they follow the reader's
 * language: where it writes a decimal comma, a spreadsheet splits columns on
 * ";". Numbers are the caller's to write with the reader's mark.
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
 * A value as one CSV field: quoted only when it has to be.
 *
 * A quote inside a quoted field is doubled — that is the whole of RFC 4180
 * on the subject, and the reason a product named 12" Pan does not shift
 * every column after it. A formula is defused with a leading tab.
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
 * Hand the reader a CSV file.
 *
 * The byte-order mark goes in front unconditionally: without it Excel reads
 * the file in the system code page, and every name with an accent in it
 * arrives broken.
 */
export function downloadCsv(content: string, filename: string): void {
  downloadBlob(
    new Blob(["﻿" + content], { type: "text/csv;charset=utf-8;" }),
    filename,
  );
}
