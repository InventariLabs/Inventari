import { useState } from "react";
import { useTranslation } from "react-i18next";

import { downloadBlob } from "@/module-sdk";

import { rentalsApi, type Charges, type PaperKind } from "../api/rentals";

/** Downloads the booking's quote or agreement under its own number. */
export function usePaperPrint(bookingId: string, charges: Charges) {
  const { i18n } = useTranslation("rentals");
  const [printing, setPrinting] = useState<PaperKind | null>(null);
  const [printFailed, setPrintFailed] = useState(false);
  async function print(kind: PaperKind) {
    setPrintFailed(false);
    setPrinting(kind);
    try {
      const blob = await rentalsApi.paper(bookingId, kind, i18n.language);
      const number =
        kind === "quote" ? charges.quote_number : charges.agreement_number;
      downloadBlob(blob, `${number.replaceAll("/", "-")}.pdf`);
    } catch {
      setPrintFailed(true);
    } finally {
      setPrinting(null);
    }
  }
  return { print, printing, printFailed };
}
