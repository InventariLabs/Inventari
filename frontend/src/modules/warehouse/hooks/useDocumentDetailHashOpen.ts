import { useEffect } from "react";
import { useCanWrite } from "@/hooks/useCanWrite";

/** The doc fields the hash effects read — structural on purpose, the way
 * `confirmDialogMessage` in the page takes its doc. */
interface HashOpenDoc {
  status: string;
  type: string;
}

/** Opens the page's modals from the URL hash, kept here so the page's render
 * stays a render: `#edit` on a DRAFT (the CTA on the rejected banner —
 * without this handler the link would be a dead anchor), except a correction
 * whose header is always refused an edit and is applied from its page, and
 * on a CONFIRMED
 * document `#receive`, `#pick` and `#execute` open the floor flow straight
 * from a scanned printout — the same hashes the ScanPage derives from the
 * scan response's document_mode. Every one of them writes, so an account
 * that may not write gets the page alone.
 */
export function useDocumentDetailHashOpen(
  hash: string,
  doc: HashOpenDoc | undefined,
  setEditOpen: (open: boolean) => void,
  setReceivingOpen: (open: boolean) => void,
  setPickingOpen: (open: boolean) => void,
  setExecutionOpen: (open: boolean) => void,
): void {
  const canWrite = useCanWrite("warehouse");
  const openable = canWrite ? doc : undefined;
  useEffect(() => {
    if (
      hash === "#edit" &&
      openable?.status === "DRAFT" &&
      openable.type !== "CORRECTION"
    ) {
      setEditOpen(true);
    }
  }, [hash, openable?.status, openable?.type, setEditOpen]);

  useEffect(() => {
    if (
      hash === "#receive" &&
      openable?.status === "CONFIRMED" &&
      ["IN", "INTERNAL_IN"].includes(openable.type)
    ) {
      setReceivingOpen(true);
    }
  }, [hash, openable?.status, openable?.type, setReceivingOpen]);

  useEffect(() => {
    if (
      hash === "#pick" &&
      openable?.status === "CONFIRMED" &&
      ["OUT", "INT", "INTERNAL_OUT"].includes(openable.type)
    ) {
      setPickingOpen(true);
    }
  }, [hash, openable?.status, openable?.type, setPickingOpen]);

  useEffect(() => {
    if (
      hash === "#execute" &&
      openable?.status === "CONFIRMED" &&
      openable.type !== "CORRECTION"
    ) {
      setExecutionOpen(true);
    }
  }, [hash, openable?.status, openable?.type, setExecutionOpen]);
}
