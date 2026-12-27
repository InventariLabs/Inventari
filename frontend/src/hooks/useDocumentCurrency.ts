import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";

/**
 * The currency for a document or line: explicit, else the organization's, else
 * `undefined` (`formatMoney` then has no currency).
 */
export function useDocumentCurrency(
  documentCurrency?: string | null,
): string | undefined {
  const orgCurrency = useOrganizationCurrency();
  return documentCurrency || orgCurrency || undefined;
}
