import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Camera,
  CameraOff,
  Search,
  AlertCircle,
  Loader2,
  RefreshCcw,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Card } from "@/components/ui/Card";
import { ScannerReadyHint } from "@/components/ui/ScannerReadyHint";
import { useScanCamera } from "@/hooks/useScanCamera";
import { useTorchAvailable } from "@/module-sdk";
import { useScanResolver } from "@/hooks/useScanResolver";
import { useScannerInput } from "@/hooks/useScannerInput";
import {
  documentScanTarget,
  searchForCodeTarget,
} from "@/lib/scan/scanSubject";
import { isCartonCodeRefusal, scanLookupError } from "@/module-sdk";
import {
  useDocumentProfile,
  useDocumentTypeFormats,
} from "@/modules/warehouse/hooks/useDocumentProfile";
import { exampleReceiptNumber } from "@/modules/warehouse/lib/exampleNumber";
import { LocationContentsSheet } from "@/modules/shared/components/LocationContentsSheet";

export default function DocumentScanPage() {
  const { t } = useTranslation("warehouse");
  const { t: tScan } = useTranslation("scan");
  const navigate = useNavigate();
  const [manualNumber, setManualNumber] = useState("");
  // A carton's code names a pack, not a product: it is explained and leads to
  // the product list instead of a search for the pack's GTIN.
  const [missedCode, setMissedCode] = useState<{
    code: string;
    cartonMessage?: string;
  } | null>(null);
  const [cameraAvailable, setCameraAvailable] = useState<boolean>(true);
  const [location, setLocation] = useState<{ id: string; name: string } | null>(
    null,
  );
  // The manual field's example uses the organization's numbering format.
  const { data: profile } = useDocumentProfile();
  const { data: typeFormats } = useDocumentTypeFormats();

  useEffect(() => {
    let cancelled = false;
    const probe = async () => {
      const md = navigator.mediaDevices;
      if (!md || typeof md.enumerateDevices !== "function") {
        if (!cancelled) setCameraAvailable(false);
        return;
      }
      try {
        const devices = await md.enumerateDevices();
        const hasVideo = devices.some((d) => d.kind === "videoinput");
        if (!cancelled) setCameraAvailable(hasVideo);
      } catch {
        if (!cancelled) setCameraAvailable(false);
      }
    };
    void probe();
    return () => {
      cancelled = true;
    };
  }, []);

  // The shared registry resolves this screen's printed `?code=` QR too.
  const { resolve, isResolving } = useScanResolver({
    handle: (result) => {
      // A location label answers what is on the place, not "not a document".
      if (result.action === "set_storage_context" && result.location) {
        if ("vibrate" in navigator) navigator.vibrate(100);
        setMissedCode(null);
        setLocation(result.location);
        return true;
      }
      const target = documentScanTarget(result);
      if (!target) return false;
      if ("vibrate" in navigator) navigator.vibrate(100);
      setMissedCode(null);
      navigate(target);
      return true;
    },
    acceptUnrecognized: (code, error) => {
      setMissedCode({
        code,
        cartonMessage: isCartonCodeRefusal(error)
          ? scanLookupError(error, tScan("errorScanning"), tScan)
          : undefined,
      });
      return true;
    },
  });

  const {
    scannerError,
    isCameraActive,
    isCameraRunning,
    setIsCameraActive,
    restartCamera,
    toggleTorch,
  } = useScanCamera({
    onCodeScanned: (code) => void resolve(code),
  });
  // The torch is offered only by a camera whose track has one.
  const hasTorch = useTorchAvailable();
  // Text a hardware scanner typed into the field is the scan, not a draft.
  useScannerInput((code) => {
    setManualNumber("");
    void resolve(code);
  });

  // The switch reads off while the camera is refusing, and pressing it then
  // asks the device again.
  const handleCameraSwitch = () => {
    if (isCameraRunning) setIsCameraActive(false);
    else if (isCameraActive) restartCamera();
    else setIsCameraActive(true);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void resolve(manualNumber);
  };

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Empty state — only while camera is off and we have no lookup error */}
      {!isCameraActive && !scannerError && (
        <div
          data-testid="scan-empty-state"
          className="rounded-xl border border-dashed border-border bg-surface-raised/40 px-4 py-5 text-sm text-on-secondary"
        >
          <p className="font-medium text-on">{t("scan.emptyTitle")}</p>
          <p className="mt-1">{t("scan.emptyHint")}</p>
        </div>
      )}

      {/* No videoinput (insecure context, no webcam, permission denied): send
          the user to manual entry. */}
      {!cameraAvailable && !scannerError && (
        <div
          data-testid="scan-no-camera-fallback"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <p className="font-medium">{t("scan.noCameraTitle")}</p>
          <p className="mt-1 text-amber-800 dark:text-amber-300">
            {t("scan.noCameraHint")}
          </p>
        </div>
      )}

      {/* Camera / Manual toggle */}
      <div className="flex gap-2">
        <Button
          variant={isCameraRunning ? "default" : "outline"}
          aria-expanded={isCameraActive}
          size="sm"
          leftIcon={
            isCameraRunning ? <CameraOff size={16} /> : <Camera size={16} />
          }
          onClick={handleCameraSwitch}
        >
          {isCameraRunning ? t("scan.stopCamera") : t("scan.title")}
        </Button>
        {isCameraActive && hasTorch && (
          <Button
            variant="outline"
            size="icon"
            onClick={toggleTorch}
            aria-label={t("scan.toggleTorch")}
          >
            <Zap size={16} />
          </Button>
        )}
      </div>

      {/* Camera view. html5-qrcode makes the reader `position: relative`, so it
          is sized by width and height, with picture and decode region centred.
          The library's shading is sized for the cropped-off picture too, so it
          is off and the frame is drawn from the camera hook's --aim-w/--aim-h.
          Height is 4:3 capped to the window left, so the whole frame shows. The
          4rem floor keeps the frame (90% of height) over the 50 px
          html5-qrcode needs (else it throws, keyboard open) and still fits a
          360 px-high phone (~104 px left). */}
      {isCameraActive && (
        <div className="relative aspect-[4/3] w-full max-h-[max(4rem,calc(100dvh-16rem))] rounded-xl overflow-hidden bg-black [&_#qr-reader>div]:!border-0 [&_#qr-reader>div]:!bg-transparent">
          <div
            id="qr-reader"
            className="absolute inset-0 h-full w-full flex flex-col justify-center"
          />
          {!scannerError && (
            <div
              data-testid="scan-aim-frame"
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none rounded-2xl border border-white/80 w-[var(--aim-w,0px)] h-[var(--aim-h,0px)] shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
            />
          )}
          {scannerError && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/80">
              <div className="text-center text-white space-y-3 p-4">
                <AlertCircle size={32} className="mx-auto text-red-400" />
                <p className="text-sm">{scannerError}</p>
                {/* The field below the camera takes the code by hand, and it
                    is the way through whatever the cause was. */}
                <p className="text-xs text-white/70">
                  {t("scan:errorCameraManualHint")}
                </p>
                <Button variant="secondary" size="sm" onClick={restartCamera}>
                  <RefreshCcw size={16} className="mr-1" />
                  {t("scan:retry")}
                </Button>
              </div>
            </div>
          )}
          {/* Below the frame, which leaves a tenth of the box under it. */}
          {!scannerError && (
            <div className="absolute inset-0 flex items-end justify-center pb-2 pointer-events-none">
              <p className="text-white/60 text-xs">{t("scan.aimText")}</p>
            </div>
          )}
        </div>
      )}

      {/* Manual input */}
      <div className="space-y-1.5">
        <form onSubmit={handleManualSubmit} className="flex gap-2">
          <Input
            wrapperClassName="flex-1"
            aria-label={t("scan.placeholder")}
            value={manualNumber}
            onChange={(e) => setManualNumber(e.target.value)}
            placeholder={t("scan.placeholder")}
            leftIcon={<Search size={15} />}
            data-scanner-input=""
          />
          <Button type="submit" disabled={isResolving || !manualNumber.trim()}>
            {isResolving ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              t("scan.search")
            )}
          </Button>
        </form>
        {/* This field reads document numbers, not barcodes. No example without
            the profile: the default format may be one never used here. */}
        {profile && (
          <p className="text-xs text-on-muted">
            {t("scan.numberHint", {
              example: exampleReceiptNumber({
                numberingFormat: profile.numbering_format,
                numberPadding: profile.number_padding,
                receiptLabel: profile.type_labels?.IN,
                receiptSequenceFormat: typeFormats?.IN,
              }),
            })}
          </p>
        )}
        <ScannerReadyHint />
      </div>

      {/* Error state */}
      {missedCode && (
        <Card role="alert" className="p-4 border-red-200 bg-red-50">
          <div className="flex items-start gap-3">
            <AlertCircle size={20} className="text-red-500 shrink-0 mt-0.5" />
            <div>
              {missedCode.cartonMessage ? (
                <p className="font-medium text-red-700">
                  {missedCode.cartonMessage}
                </p>
              ) : (
                <>
                  <p className="font-medium text-red-700">
                    {t("scan.notFound")}
                  </p>
                  <p className="text-sm text-red-700 mt-0.5">
                    {t("scan.notFoundDesc")}
                  </p>
                </>
              )}
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                leftIcon={<Search size={16} />}
                onClick={() =>
                  navigate(
                    missedCode.cartonMessage
                      ? "/inventory/items"
                      : searchForCodeTarget(missedCode.code),
                  )
                }
              >
                {missedCode.cartonMessage
                  ? tScan("chooseProduct")
                  : tScan("searchForCode")}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {location && (
        <LocationContentsSheet
          location={location}
          offerLabel
          onClose={() => setLocation(null)}
        />
      )}
    </div>
  );
}
