// Mirrors the defaults of `models/profile.py` and `document_types.py`, which
// also number an organization with no profile row.
const DEFAULT_NUMBERING_FORMAT = "{TYPE}/{YEAR}/{SEQ:03d}";
const DEFAULT_NUMBER_PADDING = 3;

/** The short code each type writes when no label is set. Mirrors
 *  `SHORT_CODES` in `document_types.py`. */
const DOCUMENT_TYPE_SHORT_CODES: Record<string, string> = {
  IN: "IN",
  OUT: "OUT",
  INT: "INT",
  INTERNAL_IN: "IR",
  INTERNAL_OUT: "II",
  CORRECTION: "COR",
  ADJUSTMENT: "ADJ",
  SCRAP: "SCR",
};

export function documentTypeShortCode(type: string): string {
  return DOCUMENT_TYPE_SHORT_CODES[type] ?? type;
}

interface NumberingShape {
  numberingFormat?: string | null;
  numberPadding?: number;
  /** The profile's own label for a receipt; blank means it named none. */
  receiptLabel?: string;
  /** The receipt's own format (`DocumentTypeConfig.sequence_format`), which
   *  the server numbers by ahead of the profile's. */
  receiptSequenceFormat?: string | null;
}

export interface NumberingSettings {
  numberingFormat?: string | null;
  typeLabels?: Record<string, string | null | undefined> | null;
  /** Per-type formats (`DocumentTypeConfig.sequence_format`). A type with its
   * own is numbered by it and keeps its prefix whatever the profile's format or
   *  labels say. */
  sequenceFormats?: Record<string, string | null | undefined> | null;
  /** True while the per-type formats are unknown (loading or failed): any label
   *  or format change that could reach a prefix then counts. */
  sequenceFormatsUnknown?: boolean;
}

/** The types whose series a profile's numbering and labels shape; sales orders
 *  (`SO`) number through the same engine and label table. */
const NUMBERED_TYPES = [
  "IN",
  "OUT",
  "INT",
  "INTERNAL_IN",
  "INTERNAL_OUT",
  "CORRECTION",
  "ADJUSTMENT",
  "SCRAP",
  "SO",
] as const;

function typeLabel(
  type: string,
  typeLabels: NumberingSettings["typeLabels"],
): string {
  const own = typeLabels?.[type];
  return typeof own === "string" && own.trim()
    ? own.trim()
    : documentTypeShortCode(type);
}

/** The format a type is numbered by: its own, else the profile's, else the
 *  default — the order `_format_in_force` applies on the server. */
function formatInForce(
  numberingFormat: string | null | undefined,
  type: string,
  sequenceFormats: NumberingSettings["sequenceFormats"],
): string {
  return (
    sequenceFormats?.[type]?.trim() ||
    numberingFormat?.trim() ||
    DEFAULT_NUMBERING_FORMAT
  );
}

function prefixTemplate(
  numberingFormat: string | null | undefined,
  type: string,
  typeLabels: NumberingSettings["typeLabels"],
  sequenceFormats?: NumberingSettings["sequenceFormats"],
): string {
  return (
    formatInForce(numberingFormat, type, sequenceFormats)
      // the shape only: the sequence digits are written after it, below
      .replace(/\{SEQ:\d+d\}/g, "")
      .replace(/\{ORG_PREFIX\}/g, "")
      .replace(/\{TYPE\}/g, documentTypeShortCode(type))
      .replace(/\{TYPE_LABEL\}/g, typeLabel(type, typeLabels))
  );
}

function numberingPrefix({
  numberingFormat,
  type,
  typeLabels,
  sequenceFormats,
  date,
}: {
  numberingFormat?: string | null;
  type: string;
  typeLabels?: NumberingSettings["typeLabels"];
  sequenceFormats?: NumberingSettings["sequenceFormats"];
  date: Date;
}): string {
  return prefixTemplate(numberingFormat, type, typeLabels, sequenceFormats)
    .replace(/\{YEAR\}/g, String(date.getFullYear()))
    .replace(/\{MONTH\}/g, String(date.getMonth() + 1).padStart(2, "0"));
}

/**
 * The first number a receipt dated today gets under this numbering, so examples
 * show only numbers the profile produces. Mirrors `_build_prefix` and
 * `generate_number` in `document_numbering_service.py`.
 */
export function exampleReceiptNumber({
  numberingFormat,
  numberPadding,
  receiptLabel,
  receiptSequenceFormat,
}: NumberingShape): string {
  const now = new Date();
  const sequenceFormats = receiptSequenceFormat
    ? { IN: receiptSequenceFormat }
    : null;
  const prefix = numberingPrefix({
    numberingFormat,
    type: "IN",
    typeLabels: receiptLabel ? { IN: receiptLabel } : null,
    sequenceFormats,
    date: now,
  });
  // A format of the receipt's own states its own digits.
  const own = receiptSequenceFormat?.match(/\{SEQ:(\d+)d\}/);
  const digits = own
    ? Number(own[1])
    : (numberPadding ?? DEFAULT_NUMBER_PADDING);
  return `${prefix}${String(1).padStart(digits, "0")}`;
}

/**
 * Whether saving *next* over *saved* changes any numbered type's prefix: each
 * prefix starts its own counter at 0001, so the settings screen warns. A
 * padding change keeps the prefix; a label edit counts only with
 * `{TYPE_LABEL}`. Compared as templates: a literal year matches `{YEAR}` today
 * and not next year.
 */
export function numberingSeriesWouldChange(
  saved: NumberingSettings,
  next: NumberingSettings,
): boolean {
  if (next.sequenceFormatsUnknown) return mightChangeSeries(saved, next);
  return NUMBERED_TYPES.some(
    (type) =>
      prefixTemplate(
        saved.numberingFormat,
        type,
        saved.typeLabels,
        saved.sequenceFormats,
      ) !==
      prefixTemplate(
        next.numberingFormat,
        type,
        next.typeLabels,
        next.sequenceFormats,
      ),
  );
}

/** With the per-type formats unknown, any label or format edit beyond the
 *  digits counts: a needless warning is better than a silently split series.
 *  The format is compared with the real labels, so adding or dropping
 *  `{TYPE_LABEL}` around a saved label counts. */
function mightChangeSeries(
  saved: NumberingSettings,
  next: NumberingSettings,
): boolean {
  return NUMBERED_TYPES.some(
    (type) =>
      typeLabel(type, saved.typeLabels) !== typeLabel(type, next.typeLabels) ||
      prefixTemplate(saved.numberingFormat, type, saved.typeLabels) !==
        prefixTemplate(next.numberingFormat, type, next.typeLabels),
  );
}
