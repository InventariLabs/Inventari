import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { productionApi } from "@/modules/maker/api/production";
import type { EstimateRequest } from "@/modules/maker/types/maker";

/** What the stated ingredients would give; idle until a recipe is named. */
export function useRunEstimate(request: EstimateRequest | null) {
  return useQuery({
    queryKey: queryKeys.maker.estimate(request),
    queryFn: () => productionApi.estimate(request as EstimateRequest),
    enabled: request !== null,
    placeholderData: (prev) => prev,
  });
}

/** The yields of a recipe's recent runs from ingredients. */
export function useRecipeYields(recipeId: string) {
  return useQuery({
    queryKey: queryKeys.maker.recipeYields(recipeId),
    queryFn: () => productionApi.recipeYields(recipeId),
  });
}
