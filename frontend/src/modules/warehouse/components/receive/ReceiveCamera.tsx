import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ScanCameraPanel } from "@/components/ui/ScanCameraPanel";
import { useScanCamera } from "@/hooks/useScanCamera";
import { extractApiError } from "@/lib/errors";
import type { ProductSearchResult } from "@/modules/warehouse/api/documents";
import { findScannedProduct, type ScannedProduct } from "./findScannedProduct";
import type { ScannedLot } from "./receiveDraft";

interface Props {
  onSelect: (product: ProductSearchResult, lot?: ScannedLot) => void;
  onCarton: (scanned: ScannedProduct) => void;
  onClose: () => void;
}

/**
 * The camera of the phone's receive screen. The camera hook runs it while
 * the reader is on the page, so mounting this opens it and unmounting stops it.
 *
 * A code it reads is looked up the way a scanner's Enter in the scan field
 * is, and lands on the same callback. Its own chunk: the decoder is the
 * heaviest thing on the screen, and a phone pays for it only once the
 * worker asks for the camera.
 */
export default function ReceiveCamera({ onSelect, onCarton, onClose }: Props) {
  const { t } = useTranslation("warehouse");
  const [missed, setMissed] = useState<string | null>(null);
  const camera = useScanCamera({
    onCodeScanned: (code) => {
      findScannedProduct(code).then(
        (found) => {
          setMissed(found.product || found.carton ? null : found.code);
          if (found.product) onSelect(found.product, found.lot);
          if (found.carton) onCarton(found);
        },
        (error: unknown) =>
          toast.error(extractApiError(error, t("scan.error"))),
      );
    },
  });
  return (
    <>
      <ScanCameraPanel
        open
        pinned
        scannerError={camera.scannerError}
        isCameraActive={camera.isCameraActive}
        isTorchOn={camera.isTorchOn}
        onRetry={camera.restartCamera}
        onToggleTorch={camera.toggleTorch}
        onClose={onClose}
      />
      {missed && (
        <p role="alert" className="text-sm text-on-warning">
          {t("receive.noProductFound", { code: missed })}
        </p>
      )}
    </>
  );
}
