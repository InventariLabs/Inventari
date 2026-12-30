import { useQuery } from "@tanstack/react-query";

import { PUBLIC_LINK_HEADER, publicApi, queryKeys } from "@/module-public-sdk";

import { CATALOGUE_API, type Estimate } from "../../lib/customerPage";

/** What the server says the lines cost on those days, and how many are free. */
export function useEstimate(
  token: string,
  start: string,
  end: string,
  lines: { thing_id: string; quantity: number }[],
) {
  return useQuery({
    queryKey: [
      ...queryKeys.publicPage.read("rentals", token),
      "estimate",
      start,
      end,
      lines,
    ],
    queryFn: async () =>
      (
        await publicApi.post<Estimate>(
          `${CATALOGUE_API}/estimate`,
          { start_date: start, end_date: end, lines },
          { headers: { [PUBLIC_LINK_HEADER]: token } },
        )
      ).data,
    enabled: lines.length > 0 && Boolean(start) && end >= start,
    retry: false,
  });
}
