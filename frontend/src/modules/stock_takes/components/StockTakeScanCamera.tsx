import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Camera, CameraOff } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ScanCameraPanel } from "@/components/ui/ScanCameraPanel";
import { useScanCamera } from "@/hooks/useScanCamera";

/**
 * The phone's camera as the counting screen's scanner. Closed until asked
 * for: the cards are the work here, and a picture over them on every visit
 * would push them below the fold. What it reads takes the same path as a
 * code typed or read by a hardware scanner.
 */
export default function StockTakeScanCamera({
  open,
  onOpenChange,
  onCode,
  status,
  field,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCode: (code: string) => void;
  /** See `ScanCameraPanel`: what a phone says over the open camera. */
  status?: ReactNode;
  /** The search field the button is joined to, on a phone. */
  field?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation(["stock_takes", "scan"]);
  const {
    scannerError,
    isCameraActive,
    setIsCameraActive,
    restartCamera,
    isTorchOn,
    toggleTorch,
  } = useScanCamera({ open, onCodeScanned: onCode });

  const close = () => {
    setIsCameraActive(false);
    onOpenChange(false);
  };

  const toggle = () => {
    if (open) setIsCameraActive(false);
    else restartCamera();
    onOpenChange(!open);
  };

  const label = open ? t("scan.cameraClose") : t("scan.cameraOpen");

  return (
    <div className={field ? undefined : "mt-2 space-y-2"}>
      {field ? (
        <div className="flex">
          {field}
          <Button
            size="icon"
            variant="outline"
            onClick={toggle}
            aria-expanded={open}
            aria-label={label}
            className="h-11 w-11 shrink-0 rounded-l-none border-l-0"
          >
            <Camera size={18} aria-hidden="true" />
          </Button>
        </div>
      ) : (
        <Button
          size="sm"
          variant={open ? "primary" : "outline"}
          onClick={toggle}
          aria-expanded={open}
          leftIcon={open ? <CameraOff size={16} /> : <Camera size={16} />}
        >
          {label}
        </Button>
      )}
      <ScanCameraPanel
        open={open}
        scannerError={scannerError}
        isCameraActive={isCameraActive}
        isTorchOn={isTorchOn}
        onRetry={restartCamera}
        onToggleTorch={toggleTorch}
        onClose={close}
        onManualCode={onCode}
        status={status}
      >
        {children}
      </ScanCameraPanel>
    </div>
  );
}
