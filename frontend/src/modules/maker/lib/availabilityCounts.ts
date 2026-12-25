import type { AvailabilityResponse } from "@/modules/maker/types/maker";

/**
 * What a recipe's availability answer comes to: how many ingredients are
 * short, how many cannot be compared with the shelf, and how many whole
 * batches the stock covers. No batch count exists unless every ingredient
 * could be measured.
 */
export function availabilityCounts(data: AvailabilityResponse) {
  const total = data.ingredients.length;
  const short = data.ingredients.filter(
    (i) => i.shortage !== null && Number(i.shortage) > 0,
  ).length;
  const unknown = data.ingredients.filter(
    (i) => i.convertible === false,
  ).length;
  return {
    total,
    short,
    unknown,
    inStock: total - short,
    maxBatches: data.max_batches === null ? null : Number(data.max_batches),
  };
}
