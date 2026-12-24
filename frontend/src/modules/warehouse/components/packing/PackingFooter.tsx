import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import i18next from "i18next";
import { CheckCircle2, FileText } from "lucide-react";
import { ActionBar, PHONE_QUERY } from "@/module-sdk";
import { Button } from "@/components/ui/Button";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { runWithToast } from "@/lib/api/runWithToast";
import { downloadBlob } from "@/utils/helpers";
import { packingApi } from "@/modules/warehouse/api/packing";
import type { ShipmentCreate } from "@/modules/warehouse/api/shipments";
import type { WarehouseDocument } from "@/modules/warehouse/types";
import { ShipmentFields } from "../shipping/ShipmentFields";
import {
  EMPTY_SHIPMENT,
  leavesWithCarrier,
  type ShipmentDraft,
  shipmentError,
  shipmentPayload,
} from "../shipping/shipmentDraft";

interface Props {
  document: WarehouseDocument;
  packageCount: number;
  /** The reader may complete the dispatch from here. */
  canComplete: boolean;
  /** Goods still wait to be packed. */
  packingLeft: boolean;
  /** Brings the packing part of the page into view. */
  onPack: () => void;
  /** A skipped line still waits for an answer, which is the step due first. */
  answersLeft: boolean;
  isCompletePending: boolean;
  isWritePending: boolean;
  onComplete: (shipment?: ShipmentCreate) => void;
}

/** Every package's slip in one file, the carrier they leave with, and the
 * completion that ships them. */
export function PackingFooter({
  document,
  packageCount,
  canComplete,
  packingLeft,
  onPack,
  answersLeft,
  isCompletePending,
  isWritePending,
  onComplete,
}: Props) {
  const { t } = useTranslation("warehouse");
  const [slipPending, setSlipPending] = useState(false);
  // The picking summary hands over the carrier it already asked for.
  const carried = (useLocation().state as { shipment?: ShipmentDraft } | null)
    ?.shipment;
  const [shipment, setShipment] = useState(carried ?? EMPTY_SHIPMENT);
  const [shipmentFault, setShipmentFault] = useState<string>();
  const carrierRef = useRef<HTMLDivElement>(null);
  const isPhone = useMediaQuery(PHONE_QUERY);
  // The step can already be on the page when the summary hands the carrier over.
  useEffect(() => {
    if (carried) setShipment(carried);
  }, [carried]);

  if (packageCount < 2 && !canComplete) return null;

  const downloadAllSlips = async () => {
    setSlipPending(true);
    await runWithToast(
      async () => {
        const blob = await packingApi.slipPdf(
          document.id,
          null,
          i18next.language || "en",
        );
        downloadBlob(
          blob,
          `packing_slip_${document.number.replace(/[/\s]/g, "-")}.pdf`,
        );
      },
      { errorFallback: t("packing.errors.slipFailed") },
    );
    setSlipPending(false);
  };

  const asksCarrier = leavesWithCarrier(document.type);

  const complete = () => {
    const fault = asksCarrier ? shipmentError(shipment, t) : undefined;
    setShipmentFault(fault);
    if (fault) {
      // The button can be a whole screen away from the field it refuses.
      carrierRef.current?.querySelector("input")?.focus();
      return;
    }
    onComplete(asksCarrier ? shipmentPayload(shipment) : undefined);
  };

  return (
    <div className="space-y-4 border-t border-border pt-4">
      {canComplete && asksCarrier && (
        <div ref={carrierRef}>
          <ShipmentFields
            value={shipment}
            onChange={setShipment}
            error={shipmentFault}
          />
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {/* One package's slip is on its own card; the file of all of them
          earns a button once there is more than one. */}
        {packageCount > 1 && (
          <Button
            variant="outline"
            leftIcon={<FileText size={16} />}
            isLoading={slipPending}
            onClick={() => void downloadAllSlips()}
          >
            {t("packing.slipAll")}
          </Button>
        )}
        {canComplete && (
          <ActionBar
            inline
            pinnedOnPhone={!answersLeft}
            second={
              isPhone && packingLeft
                ? { label: t("packing.start"), onClick: onPack }
                : undefined
            }
            next={{
              label: isPhone
                ? t("packing.completeIssue")
                : t("scanSession.complete"),
              // One filled button per screen: while goods wait to be packed
              // the packing action is the next step, and completing without
              // packing stays a step away, not a rival.
              variant: packingLeft ? "outline" : "default",
              icon: <CheckCircle2 size={16} />,
              isLoading: isCompletePending,
              disabled: isWritePending,
              onClick: complete,
            }}
          />
        )}
      </div>
    </div>
  );
}
