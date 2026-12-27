/**
 * A page's total and whether counting stopped there (`total_capped`): a list growing
 * with the organization counts at most ten thousand rows, and the screen says "more
 * than" (`Pagination`'s `totalCapped`). Zero and false until the page arrives.
 */
export function pageTotal(page?: { total: number; total_capped?: boolean }): {
  total: number;
  totalCapped: boolean;
} {
  return {
    total: page?.total ?? 0,
    totalCapped: page?.total_capped ?? false,
  };
}
