import i18n from "i18next";
import { documentsApi } from "@/modules/warehouse/api/documents";
import {
  documentTitle,
  documentTypeWord,
} from "@/modules/warehouse/lib/documentTitle";
import type { SearchResult } from "@/lib/moduleRegistry";
import { formatDate } from "@/utils/formatters";

/**
 * The app-wide search's documents: those whose number holds what was typed.
 *
 * Only the number is matched. A product or a partner typed there is answered
 * by its own record, not by every document that names it.
 */
export async function searchDocumentsByNumber(
  query: string,
): Promise<SearchResult[]> {
  // Every number holds a digit, so a word asks nothing and cannot answer
  // "out" with the newest deliveries.
  if (!/\d/.test(query)) return [];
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
