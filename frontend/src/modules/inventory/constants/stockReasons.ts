/**
 * The vocabulary for "where did it go". Deleting a record and taking stock down ask it
 * with different subsets of one key family, so each word is written once.
 */
export const STOCK_REASONS = {
  USED: "USED",
  DISPOSED: "DISPOSED",
  EXPIRED: "EXPIRED",
  DAMAGED: "DAMAGED",
  LOST: "LOST",
  RETIRED: "RETIRED",
  TEST_DATA: "TEST_DATA",
  OTHER: "OTHER",
} as const;

export type StockReason = (typeof STOCK_REASONS)[keyof typeof STOCK_REASONS];

/** The i18n key for one reason — one family, so one wording. */
export const reasonLabelKey = (reason: StockReason): string =>
  `items:deletionReasons.${reason}`;

/** Why a record is being deleted. */
export const DELETION_REASONS: readonly StockReason[] = [
  STOCK_REASONS.USED,
  STOCK_REASONS.EXPIRED,
  STOCK_REASONS.DAMAGED,
  STOCK_REASONS.LOST,
  STOCK_REASONS.RETIRED,
  STOCK_REASONS.TEST_DATA,
  STOCK_REASONS.OTHER,
];

/** Why a quantity went down. */
export const CONSUMPTION_REASONS: readonly StockReason[] = [
  STOCK_REASONS.USED,
  STOCK_REASONS.DISPOSED,
  STOCK_REASONS.DAMAGED,
  STOCK_REASONS.EXPIRED,
  STOCK_REASONS.OTHER,
];

/**
 * Reasons that mean thrown out: the discard endpoint files them under DISPOSED,
 * separating a disposal from a use in the ledger, journal and waste report.
 */
const DISPOSAL_REASONS: readonly StockReason[] = [
  STOCK_REASONS.DISPOSED,
  STOCK_REASONS.DAMAGED,
  STOCK_REASONS.EXPIRED,
];

export const isDisposalReason = (reason: string): boolean =>
  DISPOSAL_REASONS.includes(reason as StockReason);
