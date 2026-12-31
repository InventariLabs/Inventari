import type { components } from "@/types/api-generated";

/**
 * Shape shared by spreadsheet imports: rows read and kept, the first refused rows
 * with reasons, and all refused rows as a file. An entity may add what its import
 * founded.
 */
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

/** The product import's answer with errors narrowed once, in `itemsApi.importItems`. */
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
  /**
   * A date field: the preview shows a date-shaped column as the stored day;
   * elsewhere text stays as written, so a date-like batch number keeps its
   * characters.
   */
  date?: boolean;
  /** The field takes a number: the preview marks a cell that is not one. */
  number?: boolean;
}

/** What the analyze step gives the mapping step about the sheet. */
export type SheetAnalysis = components["schemas"]["SheetAnalysisResponse"];

/** The same, from a source that may count neither filled cells nor unread numbers. */
export type SheetPreview = Omit<
  SheetAnalysis,
  "filled_counts" | "preview_not_numbers"
> &
  Partial<Pick<SheetAnalysis, "filled_counts" | "preview_not_numbers">>;

/** One row of the source, as the analyze step read it: column name → cell. */
export type ImportPreviewRow = components["schemas"]["ImportPreviewRow"];
