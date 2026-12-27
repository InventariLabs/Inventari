import { AlertTriangle, ClipboardList } from "lucide-react";
import { api } from "@/module-sdk";
import { queryKeys } from "@/hooks/queries/keys";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";
import { useHasPermission } from "@/hooks/useHasPermission";
import type { ActionItem } from "@/lib/moduleRegistry";

/**
 * Launcher items for in-progress stock takes. Their endpoint is asked only when the
 * stock-takes module is on and the role has `stock_takes:read` (else it refuses, which
 * would read as a failed check), with this module's own client since stock takes are
 * optional. Only the total is read.
 */
export function useInventoryActionItems(): ActionItem[] {
  const mayRead = useHasPermission("stock_takes:read");
  const { data, isError } = useModuleQuery("stock_takes", {
    queryKey: queryKeys.stockTakes.launcherActions,
    queryFn: async () =>
      (
        await api.get<{ total: number }>("/stock-takes", {
          params: { status_filter: "in_progress", limit: 5 },
        })
      ).data,
    staleTime: 2 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    retry: 1,
    extraEnabled: mayRead,
  });

  // A failed read is not "nothing in progress": say the count could not be taken and
  // link to the list.
  if (!mayRead) return [];
  if (isError) {
    return [
      {
        id: "inventory-stock-takes-unavailable",
        labelKey: "inventory:actions.stockTakesUnavailable",
        icon: AlertTriangle,
        severity: "error",
        linkTo: "/inventory/stock-takes",
      },
    ];
  }
  const count = data?.total ?? 0;
  if (count === 0) return [];

  return [
    {
      id: "inventory-stock-takes-in-progress",
      labelKey: "inventory:actions.stockTakesInProgress",
      icon: ClipboardList,
      severity: "warning",
      linkTo: "/inventory/stock-takes?status=in_progress",
      count,
    },
  ];
}
