/**
 * Whether the account may change anything in a module (`<module>:write`), so
 * screens do not offer writes the server will refuse. Pages writing a Core
 * register ask about it (`categories`, `storages`). `useHasPermission` keeps the
 * admin bypass and does not deny before /auth/me loads.
 */
import { useHasPermission } from "@/hooks/useHasPermission";

/** True when the account may create, change or remove things in *moduleName*. */
export function useCanWrite(moduleName: string): boolean {
  return useHasPermission(`${moduleName}:write`);
}

/**
 * Whether the account may change how the module behaves. Only for modules
 * declaring `:manage` (`maker`, `warehouse`, `purchase_orders`); for others it
 * denies all but admins.
 */
export function useCanManage(moduleName: string): boolean {
  return useHasPermission(`${moduleName}:manage`);
}

/** Holds a key that opens `GET /locations`; without one a location field is empty. */
export function useCanReadLocations(): boolean {
  const readsLocations = useHasPermission("locations:read");
  const readsWarehouse = useHasPermission("warehouse:read");
  const readsEquipment = useHasPermission("equipment:read");
  return readsLocations || readsWarehouse || readsEquipment;
}

/** Adding a product needs write and the location list. */
export function useCanAddProduct(): boolean {
  const canWrite = useCanWrite("items");
  const readsLocations = useCanReadLocations();
  return canWrite && readsLocations;
}

/**
 * An asset needs a location and a category: the equipment or warehouse read opens
 * both lists, or each list's own key.
 */
export function useCanAddEquipment(): boolean {
  const canWrite = useCanWrite("equipment");
  const readsEquipment = useHasPermission("equipment:read");
  const readsWarehouse = useHasPermission("warehouse:read");
  const readsLocations = useHasPermission("locations:read");
  const readsCategories = useHasPermission("categories:read");
  return (
    canWrite &&
    (readsEquipment || readsWarehouse || (readsLocations && readsCategories))
  );
}
