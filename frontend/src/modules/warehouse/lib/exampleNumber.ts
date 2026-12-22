// The defaults `models/profile.py` and `document_types.py` hold. They stand in
// while the profile is still loading — and they are what an organization with
// no profile row is numbered by anyway, so the example never names a number
// from a second opinion about what "default" means.
const DEFAULT_NUMBERING_FORMAT = "{TYPE}/{YEAR}/{SEQ:03d}";
const DEFAULT_NUMBER_PADDING = 3;

/** The short code each type writes when no label is set. Mirrors
 *  `SHORT_CODES` in `document_types.py`, so a blank label field promises the
 *  code the number really uses rather than a word from another country. */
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
  /** Per-type formats (`DocumentTypeConfig.sequence_format`). The server
   *  numbers a type by its own format when it has one, and by
   *  `numberingFormat` only when it has none, so a type with its own format
   *  keeps its prefix whatever the profile's format or labels say. */
  sequenceFormats?: Record<string, string | null | undefined> | null;
  /** True while the per-type formats are not known (still loading, or the
   *  read failed). A type may then be numbered by a format of its own that the
   *  comparison cannot see, so it answers for every label and format change
   *  that could reach a prefix. */
  sequenceFormatsUnknown?: boolean;
}

/** The types whose series a profile's numbering and labels shape. Sales
 *  orders (`SO`) number through the same engine and take their label from the
 *  same table, so a change to the table can split their series too. */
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
 * The first number a receipt dated today gets under this numbering: what the
 * helps beside a number illustrate with, so an example is always a number the
 * profile actually produces.
 *
 * It mirrors `_build_prefix` and `generate_number` in
 * `document_numbering_service.py`: `{TYPE}` writes the receipt's short code,
 * `{TYPE_LABEL}` the profile's own label for it and the short code when it has
 * named none, `{YEAR}` and `{MONTH}` the date the document carries, and the
 * sequence padded to the profile's `number_padding`. Examples written into the
 * catalogs — "PZ/2026/0001", "Receipt/2026/001" — named numbers a profile
 * without that label, or with a `{MONTH}` in its format, never gives out.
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
 * Whether saving *next* over *saved* changes the prefix of any numbered
 * document type. Every prefix has its own counter and starts at 0001, so such
 * a change splits the types it reaches into a new series while the numbers
 * already issued stay on their old prefix — the settings screen warns before
 * that happens. A padding rewrite (the `{SEQ:Nd}` width) keeps the prefix and
 * warns nothing; a label edit only counts when the format writes `{TYPE_LABEL}`.
 *
 * Compared as templates, before `{YEAR}` and `{MONTH}` are filled in: a format
 * that writes a literal year for `{YEAR}` has the same prefix today and a
 * different one next year, and the warning is about the series it starts.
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

/** The answer when the per-type formats are not known: any edit of a label, or
 *  of the profile's format beyond its digits, may reach a type that is
 *  numbered by a format of its own, so it counts. A warning the formats would
 *  have spared is the lesser harm than a series split with no warning. The
 *  profile's format is compared with the real labels, so a format that drops
 *  or adds `{TYPE_LABEL}` around a saved label still counts. */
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
