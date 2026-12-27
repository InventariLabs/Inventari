import { useOrganization } from "@/modules/settings/hooks/useOrganization";

/**
 * The organization's currency, `undefined` while unknown. No "USD" fallback: a
 * wrong currency is worse than a missing one.
 */
export function useOrganizationCurrency(): string | undefined {
  const { data: organization } = useOrganization();
  return organization?.currency ?? undefined;
}
