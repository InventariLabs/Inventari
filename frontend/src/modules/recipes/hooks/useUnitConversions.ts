import { useAppMutation } from "@/lib/api/mutationFactory";
import { recipesApi } from "@/modules/recipes/api/recipes";
import type {
  UnitConversionCreate,
  UnitConversionUpdate,
} from "@/modules/recipes/types/nutrition-defaults";
import { queryKeys } from "@/hooks/queries/keys";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";

export function useUnitConversions(lang = "en") {
  return useModuleQuery("recipes", {
    queryKey: queryKeys.recipes.unitConversionsList(lang),
    queryFn: () => recipesApi.listUnitConversions({ lang }),
    staleTime: 60_000,
  });
}

export function useCreateUnitConversion() {
  return useAppMutation(
    (data: UnitConversionCreate) => recipesApi.createUnitConversion(data),
    (qc) => {
      qc.invalidateQueries({ queryKey: queryKeys.recipes.unitConversions });
    },
  );
}

export function useUpdateUnitConversion() {
  return useAppMutation(
    ({ id, data }: { id: string; data: UnitConversionUpdate }) =>
      recipesApi.updateUnitConversion(id, data),
    (qc) => {
      qc.invalidateQueries({ queryKey: queryKeys.recipes.unitConversions });
    },
  );
}

export function useDeleteUnitConversion() {
  return useAppMutation(
    (id: string) => recipesApi.deleteUnitConversion(id),
    (qc) => {
      qc.invalidateQueries({ queryKey: queryKeys.recipes.unitConversions });
    },
  );
}
