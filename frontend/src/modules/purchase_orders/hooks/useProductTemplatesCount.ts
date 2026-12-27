import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/hooks/queries/keys";
import { productTemplatesApi } from "@/lib/api/productTemplates";

/**
 * Search needs 2 characters, so an empty catalogue shows only inside an open
 * form; this count gates the create buttons beforehand.
 */
export function useProductTemplatesCount() {
  return useQuery({
    queryKey: queryKeys.productTemplates.count,
    queryFn: productTemplatesApi.count,
    staleTime: 30_000,
  });
}
