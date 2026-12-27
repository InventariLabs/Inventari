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
  /** Answer with stock on hand, not the catalogue: for a document with no
   * location, such as a scrap, a catalogue line could not be carried out. */
  stockOnly?: boolean;
  /**
   * One row per shelf for indistinct records. Only where the executor pulls
   * across records: dispatch and scrap, never a transfer.
   */
  merge?: boolean;
  /** The document's partner: stock at other partners' places is not offered. */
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
  // Where the product stands when the narrowed location holds none.
  const [elsewhere, setElsewhere] = useState<ProductSearchResult[]>([]);
  // Only the latest request writes: a slow "ba" must not overwrite "bar".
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
          // "Elsewhere" or "all reserved" is not "not found"; a failure here
          // costs only the hint.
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
