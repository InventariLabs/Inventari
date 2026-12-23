import type { ReactNode } from "react";
import { ScanCameraPanel } from "@/components/ui/ScanCameraPanel";
import { useScanCamera } from "@/hooks/useScanCamera";

/**
 * The camera of the phone's receive screen: open while it is on the page, and
 * reading on under the answer to the last code.
 */
export function ReceiveCamera({
  onCode,
  onClose,
  status,
  actions,
  children,
}: {
  onCode: (code: string) => void;
  onClose: () => void;
  status: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}) {
  const camera = useScanCamera({ open: true, onCodeScanned: onCode });
  return (
    <ScanCameraPanel
      open
      scannerError={camera.scannerError}
      isCameraActive={camera.isCameraActive}
      isTorchOn={camera.isTorchOn}
      onRetry={camera.restartCamera}
      onToggleTorch={camera.toggleTorch}
      onClose={onClose}
      onManualCode={onCode}
      status={status}
      actions={actions}
    >
      {children}
    </ScanCameraPanel>
  );
}
