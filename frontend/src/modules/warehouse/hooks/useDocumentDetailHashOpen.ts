import { useEffect } from "react";
import { useCanWrite } from "@/hooks/useCanWrite";

/** The doc fields the hash effects read; structural on purpose. */
interface HashOpenDoc {
  status: string;
  type: string;
}

/** Opens the page's modals from the URL hash, the ones a rejected banner and a
 * scanned printout link to. `#edit` skips corrections, whose header is never
 * editable. All of them write, so a reader gets the page alone. */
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
