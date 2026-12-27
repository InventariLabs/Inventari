/**
 * How far above its plan (or the estimate of what its ingredients give) a run
 * may close before the person is asked: a quarter. A 10 kg batch finished as 12
 * kg is a good day; as 59 kg it is almost certainly a typo.
 */
const OVERPRODUCTION_SHARE = 0.25;

/** The places the server keeps a run's output and its put-in at. */
const PLACES = 4;

/**
 * A quantity at the places the server keeps it, so a float sum's hair (1.1 +
 * 2.2 is 3.3000000000000003) does not raise the question.
 */
export function serverQty(value: number): number {
  return Number(value.toFixed(PLACES));
}

/**
 * How much a typed total is above the plan or estimate, or `null` when it is
 * empty, not a number, or within the allowed share.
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
 * How much a typed total is above what went into the run, or `null` when it is
 * empty, not a number, or not above it. An output past its input is a slip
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
