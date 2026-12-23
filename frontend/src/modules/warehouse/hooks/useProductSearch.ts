import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  documentsApi,
  type ProductSearchResult,
} from "@/modules/warehouse/api/documents";
import { extractApiError } from "@/lib/errors";
import { useAtPartnerName } from "@/module-sdk";

interface UseProductSearchOptions {
  onSelect?: (product: ProductSearchResult) => void;
  /** Narrows a stock search to this location: a shelf is exact, a zone also offers the shelves below it. */
  locationId?: string | null;
  /**
   * Answer with the stock on hand rather than the product catalogue.
   *
   * A document with no location of its own, such as a scrap, gets stock on hand
   * rather than catalogue entries, since a line built from one could not be carried out.
   */
  stockOnly?: boolean;
  /**
   * Fold records nothing on a row can tell apart into one row per shelf.
   * Only honest where the executor pulls across records — set it for
   * dispatch and scrap, never for a transfer.
   */
  merge?: boolean;
  /**
   * The partner the document serves. The stock at places that stand at any
   * other partner is not offered: those goods go to that partner only.
   */
  partnerId?: string | null;
}

/** How many places-it-stands hints the picker shows for a missing product. */
const ELSEWHERE_LIMIT = 5;

/** A row at a partner's place names the partner beside the shelf. */
function namingPartners(
  rows: ProductSearchResult[],
  atPartner: ReturnType<typeof useAtPartnerName>,
): ProductSearchResult[] {
  return rows.map((row) =>
    row.at_partner_name && row.location_name
      ? {
          ...row,
          location_name: atPartner(row.location_name, row.at_partner_name),
        }
      : row,
  );
}

export function useProductSearch({
  onSelect,
  locationId,
  stockOnly = false,
  merge = false,
  partnerId,
}: UseProductSearchOptions = {}) {
  const { t } = useTranslation("warehouse");
  const atPartner = useAtPartnerName();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProductSearchResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Where the product stands when the location the search is narrowed to
  // holds none of it — see ELSEWHERE_LIMIT.
  const [elsewhere, setElsewhere] = useState<ProductSearchResult[]>([]);
  // Every keystroke is its own request and the answers do not arrive in
  // order: only the last one asked may write, or a slow answer to "ba" puts
  // its list back over the one for "bar".
  const latestRequest = useRef(0);
  // An empty stock answer about goods that are there, all of them reserved.
  const [reserved, setReserved] = useState(false);

  const search = useCallback(
    async (searchQuery: string) => {
      const request = ++latestRequest.current;
      setElsewhere([]);
      setReserved(false);
      if (!searchQuery.trim()) {
        setResults([]);
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      setError(null);

      try {
        const ofStock = stockOnly || !!locationId;
        const data = ofStock
          ? await documentsApi.stockSearch(
              searchQuery,
              locationId,
              undefined,
              merge,
              partnerId,
            )
          : await documentsApi.productSearch(searchQuery);
        if (request !== latestRequest.current) return;
        setResults(namingPartners(data, atPartner));
        if (ofStock && data.length === 0) {
          // A product stocked only in another place, or with all of its stock
          // reserved, is not "not found": the picker says which. A failure
          // here costs the hint, not the search.
          const [found, held] = await Promise.all([
            locationId
              ? documentsApi
                  .stockSearch(
                    searchQuery,
                    null,
                    ELSEWHERE_LIMIT,
                    merge,
                    partnerId,
                  )
                  .catch(() => [])
              : [],
            documentsApi
              .stockSearch(searchQuery, locationId, 1, merge, partnerId, true)
              .catch(() => []),
          ]);
          if (request !== latestRequest.current) return;
          setElsewhere(namingPartners(found, atPartner));
          setReserved(held.length > 0);
        }
      } catch (e) {
        if (request !== latestRequest.current) return;
        setError(extractApiError(e, t("form.productSearchFailed")));
        setResults([]);
      } finally {
        if (request === latestRequest.current) setIsLoading(false);
      }
    },
    [locationId, merge, stockOnly, partnerId, atPartner, t],
  );

  const selectResult = useCallback(
    (product: ProductSearchResult) => {
      onSelect?.(product);
      latestRequest.current++;
      setQuery("");
      setResults([]);
      setElsewhere([]);
      setReserved(false);
    },
    [onSelect],
  );

  const clearSearch = useCallback(() => {
    latestRequest.current++;
    setQuery("");
    setResults([]);
    setElsewhere([]);
    setReserved(false);
    setIsLoading(false);
    setError(null);
  }, []);

  return {
    query,
    setQuery,
    results,
    elsewhere,
    reserved,
    isLoading,
    error,
    search,
    selectResult,
    clearSearch,
  };
}
