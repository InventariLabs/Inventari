import i18next from "i18next";
import { toast } from "sonner";
import { downloadBlob } from "@/utils/helpers";
import { extractApiError } from "@/lib/errors";
import { documentsApi } from "@/modules/warehouse/api/documents";

/**
 * Builds the document's PDF and hands it to the browser. Outside the detail
 * page's action hook so the posted-result screen does not bundle that hook.
 */
export async function downloadDocumentPdf(
  doc: { id: string; number: string } | undefined,
  t: (key: string) => string,
  setIsPdfDownloading: (pending: boolean) => void,
): Promise<void> {
  if (!doc) return;
  setIsPdfDownloading(true);
  try {
    const lang = i18next.language || "en";
    const blob = await documentsApi.downloadPdf(doc.id, lang);
    const safeNumber = doc.number.replace(/\//g, "-").replace(/\s/g, "_");
    downloadBlob(blob, `document_${safeNumber}.pdf`);
    toast.success(t("warehouse:toast.pdfDownloaded"));
  } catch (error) {
    toast.error(extractApiError(error, t("warehouse:errors.pdfFailed")));
  } finally {
    setIsPdfDownloading(false);
  }
}
