/**
 * Why a general (non-module) location picker has nothing to offer.
 *
 * - `module-data-hidden`: locations exist that this picker would offer, but the
 *   organization keeps module-owned data out of its general lists. Turning that
 *   setting on reveals them.
 * - `nothing-to-offer`: the organization has only virtual counterparts (move
 *   targets, not places goods may land) or archived locations. The setting
 *   would reveal nothing, so do not point the reader at it.
 */
export type LocationPickerEmptyReason =
  "module-data-hidden" | "nothing-to-offer";

/**
 * What a picker is for, which decides what it may offer.
 *
 * - `general`: a list, a filter, a management screen. Follows the
 *   `show_module_data` policy, and an empty picker may name that policy as the
 *   way back.
 * - `stock`: a flow that puts goods down or takes them out (the product form,
 *   receipts, issues, moves, production). A place a vertical module owns is
 *   never offered, whatever the policy; the place a record already stands in
 *   is, so opening the record never blanks its own.
 */
export type LocationPickerPurpose = "general" | "stock";
