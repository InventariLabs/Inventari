import i18n from "i18next";
import { signedInHolds } from "@/module-sdk";
import { documentsApi } from "@/modules/warehouse/api/documents";
import {
  documentTitle,
  documentTypeWord,
} from "@/modules/warehouse/lib/documentTitle";
import type { SearchResult } from "@/lib/moduleRegistry";
import { formatDate } from "@/utils/formatters";

/** The app-wide search's documents, matched on the number only: a product or
 * partner is answered by its own record. */
export async function searchDocumentsByNumber(
  query: string,
): Promise<SearchResult[]> {
  // Every number holds a digit; without one "out" would answer with the newest
  // deliveries.
  if (!/\d/.test(query) || !signedInHolds("warehouse:read")) return [];
  const { items } = await documentsApi.list({ number: query, limit: 5 });
  return items.map((doc) => ({
    id: `document-${doc.id}`,
    title: documentTitle(i18n.t, doc),
    subtitle: [
      documentTypeWord(i18n.t, doc),
      doc.document_date ? formatDate(doc.document_date) : null,
      doc.partner_snapshot?.name,
    ]
      .filter(Boolean)
      .join(" · "),
    path: `/warehouse/documents/${doc.id}`,
    module: "warehouse",
  }));
}
