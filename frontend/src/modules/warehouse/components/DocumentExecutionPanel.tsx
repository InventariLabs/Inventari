import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import { ActionBar } from "@/module-sdk";
import { Card } from "@/components/ui/Card";
import { useCameraFillsScreen } from "@/module-sdk";
import { useScanCamera } from "@/hooks/useScanCamera";
import { useScanResolver } from "@/hooks/useScanResolver";
import { useDocumentScanResult } from "../hooks/useDocumentScanResult";
import { ExecutionLineCard } from "./ExecutionLineCard";
import { executeLabelKeyFor } from "./DocumentActionButtons";
import { ScanModeSection } from "./ScanModeSection";
import { ShipmentFields } from "./shipping/ShipmentFields";
import {
  EMPTY_SHIPMENT,
  leavesWithCarrier,
  shipmentError,
  shipmentPayload,
} from "./shipping/shipmentDraft";
import {
  typedDoneQuantity,
  useDocumentExecution,
} from "@/modules/warehouse/hooks/useDocumentExecution";
import { getDocumentLineStatus } from "@/modules/warehouse/lineStatus";
import type {
  DocumentCompletePayload,
  WarehouseDocument,
} from "@/modules/warehouse/types";

interface DocumentExecutionPanelProps {
  document: WarehouseDocument;
  isPending: boolean;
  onCancel: () => void;
  onSubmit: (data: DocumentCompletePayload) => void;
}

export function DocumentExecutionPanel({
  document,
  isPending,
  onCancel,
  onSubmit,
}: DocumentExecutionPanelProps) {
  const { t } = useTranslation(["warehouse", "common"]);
  // The Execute button sits above the metadata card, so on a phone this panel
  // opens past the fold and the tap would read as dead. The panel mounts only
  // when asked for, so scrolling on mount is enough.
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    cardRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, []);
  // Only goods coming in can be held back out of what arrived.
  const isReceipt = document.type === "IN" || document.type === "INTERNAL_IN";
  // A dispatch leaves with a carrier, and this panel is one of the doors that
  // complete it.
  const ships = leavesWithCarrier(document.type);
  const [shipment, setShipment] = useState(EMPTY_SHIPMENT);
  const [shipmentFault, setShipmentFault] = useState<string>();

  const submitWithShipment = (data: DocumentCompletePayload) => {
    const fault = ships ? shipmentError(shipment, t) : undefined;
    setShipmentFault(fault);
    if (fault) return;
    const shipped = ships ? shipmentPayload(shipment) : undefined;
    onSubmit(shipped ? { ...data, shipment: shipped } : data);
  };

  const exec = useDocumentExecution({
    document,
    onSubmit: submitWithShipment,
    t,
  });

  // A line on this document has priority, so the panel matches codes itself
  // first. A code not on the document goes to the shared registry, which tells
  // "not on this list" from "somebody else's code".
  const applyScanResult = useDocumentScanResult(
    document.lines,
    exec.applyScanToLine,
    t,
  );
  const { resolve } = useScanResolver({
    everyReadCounts: true,
    handle: async (result) => applyScanResult(result),
    // The panel already said the code is not on this document; a second, vaguer
    // message would crowd it.
    acceptUnrecognized: () => true,
  });

  const handleScannedCode = (code: string) => {
    if (exec.applyScanCode(code)) return;
    void resolve(code);
  };

  const {
    isCameraActive,
    scannerError,
    isTorchOn,
    toggleTorch,
    restartCamera,
    setIsCameraActive,
  } = useScanCamera({
    open: exec.cameraOpen,
    onCodeScanned: handleScannedCode,
  });

  // Focusing a field under the full-screen camera would raise the keyboard over
  // it, so focus waits until the camera is closed.
  const cameraCoversPage = useCameraFillsScreen() && exec.cameraOpen;
  useEffect(() => {
    if (!exec.lastScannedLineId || cameraCoversPage) return;

    const targetLine = exec.nextIncompleteLine ?? exec.scanTargetLine;
    if (!targetLine) return;

    const targetInput = globalThis.document?.getElementById(
      `done-quantity-${targetLine.id}`,
    ) as HTMLInputElement | null;
    if (!targetInput) return;

    targetInput.focus();
    targetInput.select?.();
    targetInput.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [
    cameraCoversPage,
    exec.lastScannedLineId,
    exec.nextIncompleteLine,
    exec.scanTargetLine,
  ]);

  const handleCameraToggle = () => {
    exec.handleCameraToggle(restartCamera, setIsCameraActive);
  };

  // An empty field opens the camera, as in the picking and receiving sessions.
  // An open camera showing a refusal is retried, as the press is what follows
  // allowing it.
  const applyTypedScan = () => {
    if (exec.scanValue.trim()) handleScannedCode(exec.scanValue);
    else if (!exec.cameraOpen) handleCameraToggle();
    else if (scannerError) restartCamera();
  };

  return (
    <Card
      ref={cardRef}
      className="p-4 sm:p-6 space-y-4 border-primary-200 bg-primary-50/20"
    >
      <div className="space-y-1">
        {/* The same words as the button that opens the panel: two names would
            read as two actions. */}
        <h2 className="text-sm md:text-base font-semibold text-on">
          {t(executeLabelKeyFor(document.type))}
        </h2>
        <p className="text-sm text-on-secondary">
          {t(
            document.stock_already_applied
              ? "detail.executionHelpRecordOnly"
              : "detail.executionHelp",
          )}
        </p>
      </div>

      <ScanModeSection
        scanMode={exec.scanMode}
        cameraOpen={exec.cameraOpen}
        scanValue={exec.scanValue}
        scanFeedback={exec.scanFeedback}
        scanFeedbackTone={exec.scanFeedbackTone}
        lineStatusCounts={exec.lineStatusCounts}
        scanTargetLine={exec.scanTargetLine}
        nextIncompleteLine={exec.nextIncompleteLine}
        scannerError={scannerError}
        isCameraActive={isCameraActive}
        isTorchOn={isTorchOn}
        onToggleScanMode={exec.handleScanModeToggle}
        onCameraToggle={handleCameraToggle}
        onScanValueChange={exec.setScanValue}
        onScanCode={handleScannedCode}
        onApplyScan={applyTypedScan}
        onToggleTorch={toggleTorch}
        onRetryCamera={restartCamera}
        t={t}
      />

      <div className="space-y-3">
        {document.lines.map((line) => {
          const currentDoneQty = Number(
            typedDoneQuantity(exec.values, line.id),
          );
          const expectedQty = Number(line.expected_quantity ?? line.quantity);

          return (
            <ExecutionLineCard
              key={line.id}
              line={line}
              documentStatus={document.status}
              currentDoneQuantity={currentDoneQty}
              isReceipt={isReceipt}
              requiresDiscrepancy={currentDoneQty < expectedQty}
              isActiveScanLine={exec.activeScanLineId === line.id}
              lastScannedLineId={exec.scannedLineId}
              isReasonEditorOpen={
                exec.reasonEditorOpen[line.id] ||
                Boolean(exec.reasons[line.id]?.trim())
              }
              executionLineStatus={getDocumentLineStatus(
                {
                  ...line,
                  done_quantity: currentDoneQty,
                  discrepancy_code:
                    (exec.codes[line.id] || line.discrepancy_code) ?? null,
                },
                document.status,
              )}
              values={exec.values}
              heldValues={exec.heldValues}
              codes={exec.codes}
              codeError={exec.codeErrors[line.id]}
              reasons={exec.reasons}
              onUpdateDoneQuantity={exec.updateLineDoneQuantity}
              onHeldChange={exec.setHeldForLine}
              onCodeChange={exec.setCodeForLine}
              onReasonToggle={exec.toggleReasonEditor}
              onReasonChange={exec.setReasonForLine}
              t={t}
            />
          );
        })}
      </div>

      {ships && (
        <ShipmentFields
          value={shipment}
          onChange={setShipment}
          error={shipmentFault}
        />
      )}

      {exec.error && (
        <p className="text-sm font-medium text-red-600">{exec.error}</p>
      )}

      <ActionBar
        inline
        // Over the camera the bar would cover its picture and its messages.
        pinnedOnPhone={!exec.cameraOpen}
        second={{
          label: t("common:form.cancel"),
          disabled: isPending,
          onClick: onCancel,
        }}
        next={{
          label: t(executeLabelKeyFor(document.type)),
          icon: <Check size={16} />,
          isLoading: isPending,
          onClick: exec.handleSubmit,
        }}
      />
    </Card>
  );
}
