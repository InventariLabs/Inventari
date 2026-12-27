/**
 * The ceiling of the numeric(12, 3) quantity column, mirrored from
 * `app/schemas/validators.py` (`QUANTITY_MAX_DIGITS`, `QUANTITY_SCALE`,
 * `QUANTITY_MAX`). The form may refuse more than the backend does, but never move a
 * bound.
 *
 * `npm run check:quantity-bounds` compares it, and `QUANTITY_STEP` in
 * `useUomPrecision.ts`, with the backend's constants.
 */
export const QUANTITY_MAX = 999_999_999.999;
