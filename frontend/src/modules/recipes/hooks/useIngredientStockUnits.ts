import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { productTemplatesApi } from "@/lib/api/productTemplates";

/** What a row needs to know about its ingredient's stock unit. */
export interface IngredientStockUnit {
  uomId: string;
  /** The units of the weight and the volume the card states per stock unit,
   * through which the maker reads a line in g/ml as the stocked pieces. Empty
   * when the card states neither. */
  measureUomIds: string[];
}

/**
 * The unit each linked ingredient is kept in, by template id.
 *
 * The maker refuses a BoM line whose unit cannot be read as the ingredient's
 * stock unit, and that unit lives on the product template. With it the picker
 * offers what the guard accepts. Unlinked ingredients are absent from the map,
 * and their rows keep the free picker.
 *
 * A failed read is not "no stock units": the rows would offer the free picker
 * and be refused at save, so the failure comes back beside the map for the
 * caller to say.
 */
export function useIngredientStockUnits(templateIds: Array<string | null>): {
  stockUnits: Record<string, IngredientStockUnit>;
  isError: boolean;
  error: unknown;
  refetch: () => void;
} {
  const ids = useMemo(
    () => [...new Set(templateIds.filter((id): id is string => Boolean(id)))],
    [templateIds],
  );

  const { data, isError, error, refetch } = useQuery({
    queryKey: queryKeys.recipes.ingredientStockUnits(ids),
    enabled: ids.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<Record<string, IngredientStockUnit>> => {
      const pairs = await Promise.all(
        ids.map(async (id) => {
          const template = await productTemplatesApi.get(id);
          if (!template.uom_id) return null;
          return [
            id,
            {
              uomId: template.uom_id,
              measureUomIds: [
                template.weight_value != null ? template.weight_uom_id : null,
                template.volume_value != null ? template.volume_uom_id : null,
              ].filter((id): id is string => Boolean(id)),
            },
          ] as const;
        }),
      );
      return Object.fromEntries(
        pairs.filter((pair): pair is readonly [string, IngredientStockUnit] =>
          Boolean(pair),
        ),
      );
    },
  });

  return {
    stockUnits: data ?? {},
    isError,
    error,
    refetch: () => void refetch(),
  };
}
