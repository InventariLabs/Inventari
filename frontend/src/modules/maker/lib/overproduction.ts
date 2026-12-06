/**
 * How far above its plan — or, for a run sized by its ingredients, the
 * estimate of what they give — a run may close before the person is asked to
 * say so: a quarter. A 10 kg batch finished as 12 kg is a good day; as 59 kg
 * it is almost certainly a typo, and the ingredients stay as planned either
 * way.
 */
const OVERPRODUCTION_SHARE = 0.25;

/** The places the server keeps a run's output and its put-in at. */
const PLACES = 4;

/**
 * A quantity at the places the server keeps it. A sum of floats can land a
 * hair above the figure it equals — 1.1 + 2.2 is 3.3000000000000003 — and a
 * comparison at full float precision would ask about that hair.
 */
export function serverQty(value: number): number {
  return Number(value.toFixed(PLACES));
}

/**
 * The quantity a typed total puts above the plan or estimate, or `null` when
 * the total is empty, not a number, or within the allowed share of it.
 */
export function overproductionExtra(
  planned: string | number | null | undefined,
  typed: string,
): number | null {
  const plan = serverQty(Number(planned));
  const actual = typed.trim() === "" ? NaN : serverQty(Number(typed));
  if (!Number.isFinite(plan) || !Number.isFinite(actual) || plan <= 0) {
    return null;
  }
  return actual > serverQty(plan * (1 + OVERPRODUCTION_SHARE))
    ? serverQty(actual - plan)
    : null;
}

/**
 * The quantity a typed total puts above what went into the run, or `null`
 * when the total is empty, not a number, or not above it. Nothing comes out
 * of a run that did not go into it, so an output past its input is a slip
 * whatever the recipe's yield says.
 */
export function aboveInputExtra(
  putIn: string | number | null | undefined,
  typed: string,
): number | null {
  const input = serverQty(Number(putIn));
  const actual = typed.trim() === "" ? NaN : serverQty(Number(typed));
  if (!Number.isFinite(input) || !Number.isFinite(actual) || input <= 0) {
    return null;
  }
  return actual > input ? serverQty(actual - input) : null;
}
