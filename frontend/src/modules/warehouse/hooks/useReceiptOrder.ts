import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  useOpenPurchaseOrders,
  useOrderSupplier,
} from "@/hooks/useOpenPurchaseOrders";
import type { ReceiptDraft } from "@/modules/warehouse/hooks/useReceiptDraft";
import {
  withOrderLines,
  withoutOrderLines,
  type ReceiveSource,
} from "@/modules/warehouse/components/receive/receiveDraft";

/**
 * The order named by `?order=`, whose supplier opens the sheet on its lines.
 * Applied once: a supplier chosen afterwards wins over the link.
 */
function useLinkedOrder(
  setPartnerId: (id: string) => void,
  /** The supplier source is chosen: only its sheet starts from an order. */
  offer: boolean,
) {
  const [searchParams] = useSearchParams();
  const orderId = searchParams.get("order");
  const { partnerId } = useOrderSupplier(offer ? orderId : null);
  const applied = useRef(false);
  useEffect(() => {
    if (!offer || applied.current || !partnerId) return;
    applied.current = true;
    setPartnerId(partnerId);
  }, [offer, partnerId, setPartnerId]);
  return { orderId, partnerId };
}

/** The order the reader chose, or the first one the supplier has open. */
function chosenOf<T extends { id: string }>(orders: T[], id: string | null) {
  return orders.find((order) => order.id === id) ?? orders[0] ?? null;
}

/**
 * The order the sheet is filled from: the linked one, else the chosen one,
 * else the supplier's first. Hand-typed lines stay when it changes; the
 * previous order's lines go, as they do with another supplier or source.
 */
export function useReceiptOrder(
  draft: ReceiptDraft,
  sheet: {
    setFocusLineKey: (key: string | null) => void;
    /** The last refusal was about the sheet as it was. */
    clearError: () => void;
  },
) {
  const { source, partnerId, setPartnerId, setLines } = draft;
  const { setFocusLineKey, clearError } = sheet;
  // Only a supplier's delivery brings a purchase order.
  const supplierSource = source === "supplier";
  const linked = useLinkedOrder(setPartnerId, supplierSource);
  const orders = useOpenPurchaseOrders(
    supplierSource ? partnerId || null : null,
  );
  const [chosenOrderId, setChosenOrderId] = useState(linked.orderId);
  const chosen = useMemo(
    () => chosenOf(orders.orders, chosenOrderId),
    [orders.orders, chosenOrderId],
  );
  const loadedOrder = useRef<string | null>(null);

  // The cache may be a delivery behind, and lines taken from it would not be
  // replaced when the fresh answer arrives: wait for the read under way.
  const reading = orders.isFetching;

  useEffect(() => {
    if (reading || !chosen || loadedOrder.current === chosen.id) return;
    loadedOrder.current = chosen.id;
    setLines((current) =>
      withOrderLines(withoutOrderLines(current), chosen.lines),
    );
    setFocusLineKey(null);
  }, [chosen, reading, setFocusLineKey, setLines]);

  /** Another supplier or another delivery: no order is chosen or loaded. */
  const forget = useCallback(() => {
    setChosenOrderId(null);
    loadedOrder.current = null;
  }, []);

  const startOver = () => {
    forget();
    clearError();
    setLines(withoutOrderLines);
  };

  const changePartner = (next: string) => {
    // The supplier already chosen is not another supplier: its order and the
    // lines taken from it stay, as they do for a source pressed twice.
    if (next === partnerId) return;
    setPartnerId(next);
    startOver();
  };

  // Partner, order and the order's rows belonged to the previous source (only a
  // delivery may credit an order); typed rows stay. Re-pressing the chosen
  // source changes nothing, or it would lose the counted receipt.
  const changeSource = (next: ReceiveSource) => {
    if (next === source) return;
    draft.setSource(next);
    setPartnerId("");
    startOver();
    // The document number belonged to the previous source's paperwork.
    draft.setExternalReference("");
  };

  // The note and the phone's door wait for the drafts too, so "nothing is
  // waiting" is never said before they answered.
  const loading = orders.isLoading || Boolean(orders.unconfirmedLoading);

  return {
    chosen,
    linkedPartnerId: linked.partnerId,
    loading,
    forget,
    changePartner,
    changeSource,
    /** What the delivery's fields show of the supplier's orders. */
    field: {
      loading,
      error: orders.error,
      onRetry: () => void orders.refetch(),
      count: orders.orders.length,
      chosenId: chosen?.id ?? null,
      chosenNumber: chosen?.number ?? null,
      chosenLineCount: chosen?.lines.length ?? 0,
      options: orders.orders.map((order) => ({
        id: order.id,
        number: order.number,
        lineCount: order.lines.length,
      })),
      onChange: setChosenOrderId,
      unconfirmed: orders.unconfirmedOrders ?? [],
    },
  };
}
