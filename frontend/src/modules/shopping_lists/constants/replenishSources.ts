/**
 * What the replenish button and its modal ask the engine for. Shared, so both use one
 * query key and show the same answer; without it the engine returns every source,
 * expired products included.
 */
export const REPLENISH_SUGGESTION_SOURCES = {
  include_low_stock: true,
  include_frequent: false,
  include_expiring: false,
} as const;
