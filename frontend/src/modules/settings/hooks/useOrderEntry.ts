import { useQuery } from "@tanstack/react-query";

import { useModules } from "@/contexts/ModulesContext";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useHasPermission } from "@/hooks/useHasPermission";
import { queryKeys } from "@/hooks/queries/keys";
import { modulesApi } from "@/lib/api/modules";

/** Where "take an order" leads for this account. */
export interface OrderEntry {
  to: string;
  /** Sales is still to be switched on: the address is its card in the store. */
  switchOn: boolean;
}

/**
 * The way to an order, for the screens a person looks at before Sales is on.
 *
 * With Sales on it is the new order form. With it off only an administrator,
 * who can switch it on, gets an answer, and only when this installation offers
 * the module. It is null while the workspace is focused on another module.
 *
 * @param ask - false while the screen asking is closed, so it reads nothing.
 */
export function useOrderEntry(ask = true): OrderEntry | null {
  const { isModuleEnabled, focusModule, hiddenModules } = useModules();
  const enabled = isModuleEnabled("sales");
  const canWrite = useCanWrite("sales");
  const isAdmin = useHasPermission("admin:access");
  const mayOffer = ask && !enabled && !focusModule && isAdmin;
  const { data: offered } = useQuery({
    queryKey: queryKeys.modules.available,
    queryFn: () => modulesApi.getAvailable(),
    enabled: mayOffer,
  });

  if (enabled) {
    return canWrite && !hiddenModules.includes("sales")
      ? { to: "/sales/orders/new", switchOn: false }
      : null;
  }
  return mayOffer && offered?.some((module) => module.name === "sales")
    ? { to: "/apps?module=sales", switchOn: true }
    : null;
}
