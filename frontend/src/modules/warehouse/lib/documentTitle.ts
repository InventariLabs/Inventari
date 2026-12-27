type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * A draft's temporary identifier (see `temporary_number` in the backend):
 * `DRAFT-`, eleven hex characters, the last a letter. A register number ends on
 * a digit.
 */
const DRAFT_IDENTIFIER = /^DRAFT-[0-9A-F]{11}[A-F]$/;

/** Whether *number* is a draft's temporary identifier rather than a number
 * the register issued. */
export function isTemporaryNumber(number: string): boolean {
  return DRAFT_IDENTIFIER.test(number);
}

/** Whether the document already carries a number of the register, which
 * makes it a record that stands rather than a plan to discard. */
export function isNumberedDocument(doc: { number?: string | null }): boolean {
  return !!doc.number && !isTemporaryNumber(doc.number);
}

/** A document's kind in words; one this build does not know stays as sent. */
export function documentTypeWord(t: Translate, doc: { type: string }): string {
  return t(`warehouse:types.${doc.type}`, { defaultValue: doc.type });
}

/**
 * A confirmed document is called by its number; a draft by its kind and the
 * tail of its identifier, since the raw one reads as an error.
 */
export function documentTitle(
  t: Translate,
  doc: { number: string; type: string },
): string {
  if (!isTemporaryNumber(doc.number)) return doc.number;
  return t("warehouse:draftTitle", {
    type: documentTypeWord(t, doc),
    suffix: doc.number.slice(-4),
  });
}
