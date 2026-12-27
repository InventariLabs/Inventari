import { useQuery } from "@tanstack/react-query";

import { api } from "@/module-sdk";
import { queryKeys } from "@/hooks/queries/keys";

/** What a movement says about the document it came from. */
export interface DocumentSource {
  number: string;
  /** The day the document is filed under. */
  document_date?: string | null;
}

/**
 * Numbers and dates of one page's document sources, asked once for the page. Disabled
 * when no row has a document, or `enabled` says the register is not there (module off).
 * The register is the warehouse's, read over HTTP with this module's client since the
 * warehouse is optional.
 */
export function useDocumentNumbers(
  ids: (string | null | undefined)[],
  enabled = true,
) {
  const named = [...new Set(ids.filter((id): id is string => !!id))].sort();

  return useQuery({
    queryKey: queryKeys.documents.sourceNumbers(named),
    queryFn: async () => {
      const { data: page } = await api.get<{
        items: ({ id: string } & DocumentSource)[];
      }>("/warehouse/documents", {
        params: { ids: named, limit: 100 },
        // `?ids=a&ids=b`: axios would send `ids[]`, which the server ignores, returning
        // an unfiltered list.
        paramsSerializer: { indexes: null },
      });
      const sources: Record<string, DocumentSource> = {};
      for (const doc of page.items) sources[doc.id] = doc;
      return sources;
    },
    enabled: enabled && named.length > 0,
    staleTime: 5 * 60 * 1000,
  });
}
