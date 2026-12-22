import type { components } from "@/types/api-generated";

/** The shape every spreadsheet import shares.
 *
 * The server reports how many rows it read, how many it kept and, for the
 * first few refused, the row number and the reason — products and partners
 * alike — with every refused row as a file. An entity may add what its import
 * founded on the way. */
export interface ImportRowError {
  row: number;
  error: string;
}

export interface ImportOutcome {
  total: number;
  imported: number;
  /** Rows written onto a record already here, and rows left alone: only an
   *  import that matches rows to records reports them. */
  updated?: number;
  skipped?: number;
  failed: number;
  errors: ImportRowError[];
  refused_file?: components["schemas"]["RefusedRowsFile"] | null;
}

/** How far a background import has got: rows read of rows in the sheet. */
export interface ImportProgress {
  processed: number;
  total: number;
}

/** Which sheet column feeds which field; the empty string means skip. */
export type ImportMapping = Record<string, string>;

/**
 * The product import's answer as the wizard reads it: the schema's counts
 * with the errors list narrowed to the rows the server actually builds —
 * the narrowing itself happens once, in `itemsApi.importItems`.
 */
export type ItemImportOutcome = components["schemas"]["ItemImportResponse"] & {
  errors: ImportRowError[];
};

/** The partner import's answer, narrowed the same way in `partnersApi`. */
export type PartnerImportOutcome =
  components["schemas"]["PartnerImportResponse"] & {
    errors: ImportRowError[];
  };

/** A field the mapping step offers, with its label already translated. */
export interface MappingField {
  key: string;
  label: string;
  required?: boolean;
  /** The field stores a date: the preview shows a date-shaped column as the
   *  day it will be stored, where every other field shows the text as
   *  written, so a batch number that reads like a date keeps its characters. */
  date?: boolean;
  /** The field takes a number: the preview marks a cell that is not one. */
  number?: boolean;
}

/** What the analyze step tells the mapping step about the uploaded sheet.
 *
 * The generated contract itself, not a second spelling of it: headers alone
 * were not enough — a mapping chosen against column names and nothing else
 * cannot be checked by the person choosing it. */
export type SheetAnalysis = components["schemas"]["SheetAnalysisResponse"];

/** One row of the source, as the analyze step read it: column name → cell. */
export type ImportPreviewRow = components["schemas"]["ImportPreviewRow"];
