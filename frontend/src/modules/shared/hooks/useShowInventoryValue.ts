import { useModuleQuery } from "@/hooks/queries/useModuleQuery";
import { statsConfigApi, type StatsConfig } from "@/lib/api/statsConfig";
import { queryKeys } from "@/hooks/queries/keys";
import { useModules } from "@/contexts/ModulesContext";

/**
 * Whether to show aggregated stock value, for screens outside the stats module:
 * the products list's footer, the valuation section and the stock-as-of report.
 * The price of one product is not part of it.
 *
 * Reads `stats.show_inventory_value`, which the home profile presets to off; an
 * admin can turn it on.
 *
 * False while the answer is on its way, so a value that is withheld never shows
 * for the first paint. True, the backend default, where the stats module is off
 * or the config could not be read.
 */
export function useShowInventoryValue(): boolean {
  return useInventoryValueVisibility() ?? false;
}

/** The same decision, `undefined` while it is not known yet. */
export function useInventoryValueVisibility(): boolean | undefined {
  const { isLoading: modulesLoading } = useModules();
  const { data: config, isLoading } = useModuleQuery<StatsConfig>("stats", {
    queryKey: queryKeys.stats.config,
    queryFn: () => statsConfigApi.get(),
  });
  if (modulesLoading || isLoading) return undefined;
  return config?.show_inventory_value ?? true;
}
