import { useCallback, useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { PACKING_HASH } from "@/modules/warehouse/components/packing/packingHash";
import type { ShipmentCreate } from "@/modules/warehouse/api/shipments";
import type { ShipmentDraft } from "@/modules/warehouse/components/shipping/shipmentDraft";
import type {
  DocumentCompletePayload,
  WarehouseDocument,
} from "@/modules/warehouse/types";

/** What a list's picking sheet leaves for the document's page to finish. */
interface HandedOver {
  completeAfterPicking?: { shipment?: ShipmentCreate };
}

/**
 * How a list ends a picking sheet over one document: Pack and Complete hand it
 * to its page, which asks what a completion can stop on and offers Undo, the
 * backorder link and the Pack step. A multi-document session stays on the list.
 */
export function usePickingHandOff(onLeave: () => void) {
  const navigate = useNavigate();
  return {
    onClose: (
      completed?: boolean,
      shipment?: ShipmentCreate,
      documentId?: string,
    ) => {
      onLeave();
      if (!completed || !documentId) return;
      const state: HandedOver = { completeAfterPicking: { shipment } };
      navigate(`/warehouse/documents/${documentId}`, { state });
    },
    onPack: (shipment: ShipmentDraft, documentId: string) => {
      onLeave();
      navigate(`/warehouse/documents/${documentId}${PACKING_HASH}`, {
        state: { shipment },
      });
    },
  };
}

/**
 * The document page's half: completes what was handed over once the document
 * loads, and spends the hand-off so reload or Back does not repeat it. A
 * document no longer confirmed is left as it is.
 */
export function useHandedOverCompletion(
  doc: WarehouseDocument | undefined,
  complete: (shipment?: ShipmentCreate) => void,
) {
  const location = useLocation();
  const navigate = useNavigate();
  const handed = (location.state as HandedOver | null)?.completeAfterPicking;
  const taken = useRef(false);
  useEffect(() => {
    if (!handed || !doc || taken.current) return;
    taken.current = true;
    navigate(location, { replace: true, state: null });
    if (doc.status === "CONFIRMED") complete(handed.shipment);
  }, [handed, doc, complete, navigate, location]);
}

/**
 * Completes a scanned document, with its shipment if any, and takes the list's
 * hand-off. A failed completion with a shipment goes to the Pack step, which
 * keeps what was typed, so completing there does not ship without it.
 */
export function useSessionCompletion(
  doc: WarehouseDocument | undefined,
  docId: string | undefined,
  {
    complete,
    onCompleted,
    onRefused,
  }: {
    complete: (
      payload: { id: string; data?: DocumentCompletePayload },
      opts: {
        onSuccess: (completed?: WarehouseDocument) => void;
        onError: (err: unknown) => void;
      },
    ) => void;
    onCompleted: (completed?: WarehouseDocument) => void;
    onRefused: (err: unknown, payload: DocumentCompletePayload) => void;
  },
) {
  const navigate = useNavigate();
  const handleSessionComplete = useCallback(
    (shipment?: ShipmentCreate) => {
      if (!docId) return Promise.resolve();
      const payload: DocumentCompletePayload = shipment ? { shipment } : {};
      // Settles with the request, so a caller's question stays open and busy.
      return new Promise<void>((settled) => {
        complete(
          { id: docId, data: shipment ? payload : undefined },
          {
            onSuccess: (completed) => {
              onCompleted(completed);
              settled();
            },
            // A question (undated line, other unit) is answered on a retry
            // built from the document's quantities.
            onError: (err) => {
              onRefused(err, payload);
              if (shipment) {
                const kept: ShipmentDraft = {
                  carrier: shipment.carrier,
                  trackingNumber: shipment.tracking_number ?? "",
                };
                navigate(
                  { hash: PACKING_HASH },
                  { replace: true, state: { shipment: kept } },
                );
              }
              settled();
            },
          },
        );
      });
    },
    [docId, complete, onCompleted, onRefused, navigate],
  );
  useHandedOverCompletion(doc, handleSessionComplete);
  return handleSessionComplete;
}
