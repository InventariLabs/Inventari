/**
 * How far above its plan — or, for a run sized by its ingredients, the
 * estimate of what they give — a run may close before the person is asked to
 * say so: a quarter. A 10 kg batch finished as 12 kg is a good day; as 59 kg
 * it is almost certainly a typo, and the ingredients stay as planned either
 * way.
 */
const OVERPRODUCTION_SHARE = 0.25;

/**
 * The quantity a typed total puts above the plan or estimate, or `null` when
 * the total is empty, not a number, or within the allowed share of it.
 */
export function overproductionExtra(
  planned: string | number | null | undefined,
  typed: string,
): number | null {
  const plan = Number(planned);
  const actual = typed.trim() === "" ? NaN : Number(typed);
  if (!Number.isFinite(plan) || !Number.isFinite(actual) || plan <= 0) {
    return null;
  }
  return actual > plan * (1 + OVERPRODUCTION_SHARE) ? actual - plan : null;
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
  const input = Number(putIn);
  const actual = typed.trim() === "" ? NaN : Number(typed);
  if (!Number.isFinite(input) || !Number.isFinite(actual) || input <= 0) {
    return null;
  }
  return actual > input ? actual - input : null;
}
