import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useModules } from "@/contexts/ModulesContext";
import { useFormGuard } from "@/hooks/useFormGuard";
import type { OpenPurchaseOrderLine } from "@/hooks/useOpenPurchaseOrders";
import { useShowDocumentValue } from "@/modules/warehouse/hooks/useShowDocumentValue";
import {
  RECEIVE_SOURCE_TYPE,
  sheetHasWork,
  type ReceiveDraftLine,
  type ReceiveSource,
} from "@/modules/warehouse/components/receive/receiveDraft";

/** What the reader puts on the receipt: who it is from, where to, its rows. */
export function useReceiptDraft() {
  const partnersEnabled = useModules().isModuleEnabled("partners");
  const [source, setSource] = useState<ReceiveSource>("supplier");
  const docType = RECEIVE_SOURCE_TYPE[source];
  const valueNeeded = useShowDocumentValue(docType);
  const [pricesChoice, setPricesChoice] = useState<boolean | null>(null);
  const [partnerId, setPartnerId] = useState("");
  const [targetLocationId, setTargetLocationId] = useState("");
  const [externalReference, setExternalReference] = useState("");
  const [lines, setLines] = useState<ReceiveDraftLine[]>([]);

  return {
    partnersEnabled,
    source,
    setSource,
    docType,
    partnerId,
    setPartnerId,
    targetLocationId,
    setTargetLocationId,
    externalReference,
    setExternalReference,
    lines,
    setLines,
    prices: {
      needed: valueNeeded,
      shown: pricesChoice ?? valueNeeded,
      choose: setPricesChoice,
    },
  };
}

export type ReceiptDraft = ReturnType<typeof useReceiptDraft>;

/** Asks before leaving an unsaved sheet; returns whether it holds any work. */
export function useReceiptGuard(
  draft: Pick<ReceiptDraft, "lines" | "externalReference" | "partnerId">,
  order: {
    linkedPartnerId: string | null;
    chosen: { lines: OpenPurchaseOrderLine[] } | null;
  },
  /** The receipt is posted: the sheet behind the answer holds nothing to lose. */
  posted: boolean,
) {
  const { t } = useTranslation("warehouse");
  const holdsWork =
    !posted &&
    sheetHasWork({
      lines: draft.lines,
      externalReference: draft.externalReference,
      partnerId: draft.partnerId,
      linkedPartnerId: order.linkedPartnerId,
      orderLines: order.chosen?.lines ?? [],
    });
  useFormGuard(holdsWork, t("receive.guardName"));
  return holdsWork;
}
