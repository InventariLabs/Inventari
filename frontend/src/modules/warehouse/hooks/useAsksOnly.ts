import { useHasPermission } from "@/hooks/useHasPermission";

/**
 * Somebody who may ask the warehouse for goods and may not read it: their one
 * screen is their own requests. False while the permissions are not yet known.
 */
export function useAsksOnly(): boolean {
  const reads = useHasPermission("warehouse:read");
  const asks = useHasPermission("warehouse:request");
  return asks && !reads;
}
