import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCcw, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { TypeCodeFromCamera } from "@/components/ui/ScanCodeEntry";
import {
  ScanCameraError,
  ScanTopControls,
  ScanViewfinder,
} from "@/components/ui/ScanViewfinder";
import { Sheet, type SheetZTier } from "@/components/ui/Sheet";
import { cn } from "@/lib/utils";
import { useCameraFillsScreen, useCameraTurn } from "@/hooks/useCameraTurn";
import { useTorchAvailable } from "@/hooks/useTorchAvailable";

interface ScanCameraPanelProps {
  /** Whether the panel is on screen. The camera itself is the caller's hook. */
  open: boolean;
  scannerError: string | null;
  isCameraActive: boolean;
  isTorchOn: boolean;
  onRetry: () => void;
  onToggleTorch: () => void;
  onClose: () => void;
  /** From `md` up, where the panel sits in the page. */
  className?: string;
  /**
   * What the last code came to, in a sheet over the bottom of the phone's
   * full-screen camera. From `md` up the page beside the panel says it.
   */
  children?: ReactNode;
  /** The buttons under `children`, which do not scroll away with it. */
  actions?: ReactNode;
  /** Said over the phone's picture: how far the work has come. */
  status?: ReactNode;
  /**
   * Takes a code typed by hand from the phone's full screen. Leave it out
   * where the field the camera fills is itself the place to type.
   */
  onManualCode?: (code: string) => void;
  /** The phone's layer, above the sheet the camera is opened from. */
  zIndex?: SheetZTier;
}

/** The height of an element that comes and goes, kept as it changes. */
function useMeasuredHeight() {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => setHeight(element.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      setHeight(0);
    };
  }, [element]);
  return [setElement, height] as const;
}

/**
 * The phone's camera: the whole screen, over the page it was opened from and
 * back onto it. The answer to a code docks at the bottom while the camera
 * goes on reading, and the picture moves up by half its height, so the frame
 * stands in the part left free. It moves rather than shrinks: the decoder is
 * sized to its box and a new size would start the camera again.
 */
function ScanCameraScreen({
  hasReader,
  scannerError,
  isCameraActive,
  isTorchOn,
  onRetry,
  onToggleTorch,
  onClose,
  children,
  actions,
  status,
  onManualCode,
  zIndex,
}: Omit<ScanCameraPanelProps, "open" | "className"> & { hasReader: boolean }) {
  const { t } = useTranslation("scan");
  const [answerRef, answerHeight] = useMeasuredHeight();
  const hasAnswer = Boolean(children || actions);
  return (
    <Sheet
      open
      fullBleed
      onClose={onClose}
      zIndex={zIndex}
      aria-label={t("scannerTitle")}
      className="bg-black"
    >
      <div
        data-scanner-screen=""
        className="relative min-h-0 flex-1 overflow-hidden bg-black"
      >
        {hasReader && !scannerError && (
          <ScanViewfinder
            aiming={isCameraActive}
            style={{ transform: `translateY(${-answerHeight / 2}px)` }}
          />
        )}
        {scannerError && (
          <ScanCameraError
            message={scannerError}
            onRetry={onRetry}
            onManualCode={onManualCode}
            className="z-20 pt-24"
            style={{ bottom: answerHeight }}
          />
        )}
        <ScanTopControls
          onClose={onClose}
          closeLabel={t("closeCamera")}
          isTorchOn={isTorchOn}
          onToggleTorch={onToggleTorch}
          className="top-[calc(env(safe-area-inset-top,0px)+1rem)] gap-2 px-4"
        >
          {status && (
            <p
              role="status"
              className="mx-auto min-w-0 rounded-full bg-black/60 px-4 py-2.5 text-center text-sm font-medium text-white"
            >
              {status}
            </p>
          )}
        </ScanTopControls>
        {hasAnswer ? (
          <div
            ref={answerRef}
            data-testid="scan-answer"
            className="absolute inset-x-0 bottom-0 z-30 flex max-h-[65%] flex-col rounded-t-3xl bg-surface-card shadow-xl"
          >
            <div
              aria-hidden="true"
              className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-border"
            />
            <div
              className={cn(
                "min-h-0 overflow-y-auto px-4 pt-3",
                actions
                  ? "pb-3"
                  : "pb-[calc(env(safe-area-inset-bottom,0px)+1rem)]",
              )}
            >
              {children}
            </div>
            {actions && (
              // The strip the scrolling part keeps for its scrollbar, so the
              // buttons and the fields share one edge.
              <div className="shrink-0 overflow-hidden px-4 pt-1 [scrollbar-gutter:stable] pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)]">
                {actions}
              </div>
            )}
          </div>
        ) : (
          !scannerError && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-4 px-4 pb-[calc(env(safe-area-inset-bottom,0px)+2rem)]">
              <p
                data-testid="scan-instructions"
                className="rounded-full bg-black/60 px-4 py-2 text-center text-sm text-white"
              >
                {t("pointCamera")}
              </p>
              {onManualCode && (
                <TypeCodeFromCamera onCode={onManualCode} zIndex={zIndex} />
              )}
            </div>
          )
        )}
      </div>
    </Sheet>
  );
}

/**
 * The drawn camera of every scanner opened from a screen: the reader area,
 * the torch, the refusal and the way back out of it. A caller owns its own
 * `useScanCamera` (telling it when it is `open`) and its own button. Below
 * `md` it fills the screen; from `md` up it is a panel where the caller put it.
 */
export function ScanCameraPanel({
  open,
  className,
  ...camera
}: ScanCameraPanelProps) {
  const { t } = useTranslation(["scan", "common"]);
  const hasTorch = useTorchAvailable();
  const fillsScreen = useCameraFillsScreen();
  const hasReader = useCameraTurn("view", open);

  if (!open) return null;
  if (fillsScreen)
    return <ScanCameraScreen {...camera} hasReader={hasReader} />;

  const {
    scannerError,
    isCameraActive,
    isTorchOn,
    onRetry,
    onToggleTorch,
    onClose,
  } = camera;
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-lg border border-border bg-black",
        className,
      )}
    >
      {scannerError ? (
        <div className="space-y-2 px-12 py-4 text-center text-sm text-red-400">
          <p className="break-words">{scannerError}</p>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            <RefreshCcw size={16} className="mr-1" />
            {t("scan:retry")}
          </Button>
        </div>
      ) : (
        <>
          {/* The torch is positioned against the video's own box, not the
              panel: on a wide screen the panel is wider than the square video
              and the button would land on the black beside it. */}
          <div className="relative mx-auto w-full max-w-sm">
            {hasReader && <div id="qr-reader" className="w-full" />}
            {isCameraActive && hasTorch && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onToggleTorch}
                className="absolute bottom-2 right-2 bg-black/60 text-white hover:bg-black/70"
              >
                {isTorchOn ? t("scan:torchOff") : t("scan:torchOn")}
              </Button>
            )}
          </div>
          <p className="bg-black py-1.5 text-center text-xs text-gray-400">
            {t("scan:aimAtCode")}
          </p>
        </>
      )}
      <Button
        type="button"
        variant="ghost"
        size="iconSm"
        onClick={onClose}
        aria-label={t("scan:closeCamera")}
        className="absolute top-2 right-2 bg-black/60 text-white hover:bg-black/70"
      >
        <X size={16} />
      </Button>
    </div>
  );
}

export default ScanCameraPanel;
