import { useEffect, useMemo, useRef } from "react";
import { useDocumentCurrency } from "@/hooks/useDocumentCurrency";
import { usePartnerPicker } from "@/hooks/usePartnerPicker";
import { useLocationOffer } from "@/module-sdk";
import { useDocumentProfile } from "@/modules/warehouse/hooks/useDocumentProfile";
import type { ReceiptDraft } from "@/modules/warehouse/hooks/useReceiptDraft";
import { useReceiptPlan } from "@/modules/warehouse/hooks/useReceiptPlan";
import {
  draftTotals,
  partnerTypesFor,
  shortDelivery,
  type ReceiveDraftLine,
} from "@/modules/warehouse/components/receive/receiveDraft";
import type { OpenPurchaseOrderLine } from "@/hooks/useOpenPurchaseOrders";

/** The order's currency for a sheet holding its lines, else the warehouse's. */
function useSheetCurrency(
  lines: ReceiveDraftLine[],
  order: { currency: string | null } | null,
  fallback: string | null | undefined,
) {
  const fromOrder = lines.some((line) => line.sourcePoLineId !== null);
  return useDocumentCurrency((fromOrder && order?.currency) || fallback);
}

/** With a single internal location there is nothing to choose: it is preset. */
function useOnlyWarehouse(
  total: number | undefined,
  first: { id: string }[],
  targetLocationId: string,
  setTargetLocationId: (id: string) => void,
) {
  const defaulted = useRef(false);
  useEffect(() => {
    if (defaulted.current || targetLocationId || total !== 1) return;
    defaulted.current = true;
    setTargetLocationId(first[0].id);
  }, [total, first, targetLocationId, setTargetLocationId]);
}

/** What the server says about the sheet: places, partners, money, the plan. */
export function useReceiptData(
  draft: ReceiptDraft,
  order: {
    currency: string | null;
    lines: OpenPurchaseOrderLine[];
  } | null,
) {
  // Offer only what may hold stock, never a place another module claims.
  const locations = useLocationOffer({ purpose: "stock" });
  useOnlyWarehouse(
    locations.total,
    locations.first,
    draft.targetLocationId,
    draft.setTargetLocationId,
  );
  const { data: profile } = useDocumentProfile();
  // Hidden for an internal receipt, where the picker keeps the supplier list
  // rather than reading another.
  const partnerPicker = usePartnerPicker(
    partnerTypesFor(draft.source),
    draft.partnerId || undefined,
  );
  const plan = useReceiptPlan(draft.lines, draft.targetLocationId || null);
  const totals = useMemo(() => draftTotals(draft.lines), [draft.lines]);
  // Order lines this delivery does not mention count too: a removed line did
  // not arrive.
  const short = shortDelivery(draft.lines, order?.lines ?? []);
  const currency = useSheetCurrency(
    draft.lines,
    order,
    profile?.default_currency,
  );

  return {
    locations,
    partnerPicker,
    taxHandling: profile?.tax_handling ?? "NONE",
    plan,
    totals,
    short,
    currency,
  };
}
