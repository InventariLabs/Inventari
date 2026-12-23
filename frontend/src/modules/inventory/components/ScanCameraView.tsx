import { useTranslation } from "react-i18next";
import { X, Camera, Info } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DynamicIcon } from "@/components/ui/DynamicIcon";
import {
  ManualCodeEntry,
  ScanCameraError,
  ScanTopControls,
  ScanViewfinder,
  TypeCodeFromCamera,
} from "@/module-sdk";
import { cn } from "@/lib/utils";
import { useScannerInput } from "@/hooks/useScannerInput";
import type { StorageContext } from "@/store/scanStore";
interface ScanCameraViewProps {
  isCameraActive: boolean;
  scannerError: string | null;
  isTorchOn: boolean;
  storageContext: StorageContext | null;
  onBack: () => void;
  onStartCamera: () => void;
  onRestartCamera: () => void;
  onToggleTorch: () => void;
  onClearStorageContext: () => void;
  onManualCode?: (code: string) => void;
  /**
   * Why the last code was refused, kept on screen until the next attempt or
   * a dismiss: a toast went away in seconds, and on a wide screen the page
   * underneath it is the one thing the reader looks at.
   */
  lookupFailure?: LookupFailure | null;
  onDismissLookupFailure?: () => void;
}

/** The card's surface follows the state on screen, so its rounded corners
 * never show a dark rim against the page behind it. */
function cameraSurface(
  isCameraActive: boolean,
  scannerError: string | null,
): string {
  return isCameraActive && !scannerError ? "bg-black" : "bg-surface";
}

export interface LookupFailure {
  code: string;
  message: string;
  /** Where the typed code can be searched for, when nothing recognized it. */
  onSearch?: () => void;
  /** What that way on is called, where it is not a search. */
  searchLabel?: string;
  /** Adding the product for a code nothing recognized, when the reader may. */
  onAdd?: () => void;
}

/**
 * The place a scan files into. The two full-screen panels that replace the
 * viewfinder cover the HUD, so the badge is drawn inside them as well: a
 * toast disappears, and the reader needs the place in sight while typing a
 * code by hand.
 */
function StorageContextBadge({
  context,
  onClear,
  onPanel = false,
}: {
  context: StorageContext;
  onClear: () => void;
  /** On a light panel, where the video's translucent black would not read. */
  onPanel?: boolean;
}) {
  const { t: tScan } = useTranslation(["scan", "common"]);
  return (
    <div
      data-testid="scan-storage-context"
      className={cn(
        "max-w-full border rounded-full px-4 py-2 flex items-center gap-3 text-left",
        onPanel
          ? "bg-surface-card border-border shadow-sm"
          : "bg-black/40 backdrop-blur-xl border-white/10 animate-in slide-in-from-top-4 duration-500 pointer-events-auto",
      )}
    >
      <div className="w-8 h-8 bg-accent-500 rounded-full flex items-center justify-center text-white shadow-lg shadow-accent-500/20">
        <DynamicIcon name={context.icon} size={18} strokeWidth={2.5} />
      </div>
      <div className="min-w-0 pr-2">
        <p
          className={cn(
            "text-[10px] font-medium uppercase tracking-widest leading-none mb-0.5",
            onPanel ? "text-on-muted" : "text-accent-400",
          )}
        >
          {tScan("storageContextTitle")}
        </p>
        <p
          className={cn(
            "font-medium text-xs truncate max-w-[120px]",
            onPanel ? "text-on" : "text-white",
          )}
        >
          {context.name}
        </p>
      </div>
      <Button
        variant="ghost"
        size="iconSm"
        onClick={onClear}
        aria-label={tScan("clearStorageContext")}
        className={cn(
          "rounded-full",
          onPanel
            ? "text-on-muted hover:bg-surface-raised hover:text-on"
            : "hover:bg-surface-card/10 text-white/40 hover:text-white",
        )}
      >
        <X size={14} />
      </Button>
    </div>
  );
}

export default function ScanCameraView({
  isCameraActive,
  scannerError,
  isTorchOn,
  storageContext,
  onBack,
  onStartCamera,
  onRestartCamera,
  onToggleTorch,
  onClearStorageContext,
  onManualCode,
  lookupFailure,
  onDismissLookupFailure,
}: ScanCameraViewProps) {
  const { t: tScan } = useTranslation(["scan", "common", "items"]);
  const surface = cameraSurface(isCameraActive, scannerError);
  // A hardware scanner's code takes the camera's path, from any state.
  useScannerInput((code) => onManualCode?.(code), {
    enabled: Boolean(onManualCode),
  });

  return (
    <div className={cn("flex-1 relative overflow-hidden", surface)}>
      <ScanViewfinder
        aiming={isCameraActive && !scannerError}
        surface={surface}
      />

      <ScanTopControls
        onClose={onBack}
        closeLabel={tScan("common:a11y.goBack")}
        isTorchOn={isTorchOn}
        onToggleTorch={onToggleTorch}
      >
        {/* Storage Context Bubble. Only while the viewfinder is the surface:
            a panel below covers it whole, and carries the badge itself. */}
        {storageContext && isCameraActive && !scannerError && (
          <StorageContextBadge
            context={storageContext}
            onClear={onClearStorageContext}
          />
        )}
      </ScanTopControls>

      {/* Desktop Mode / Camera Not Active Overlay. In a short window both
          overlays scroll; their parts keep their size rather than squash. */}
      {!isCameraActive && !scannerError && (
        <div
          data-testid="scan-camera-off"
          className="absolute inset-0 z-50 bg-surface flex flex-col items-center overflow-y-auto [&>*]:shrink-0 [justify-content:safe_center] p-10 text-center animate-in fade-in"
        >
          {storageContext && (
            <div className="mb-10">
              <StorageContextBadge
                context={storageContext}
                onClear={onClearStorageContext}
                onPanel
              />
            </div>
          )}
          <div className="w-32 h-32 bg-surface-card text-primary-600 rounded-2xl flex items-center justify-center mb-10 shadow-md ring-1 ring-gray-100">
            <Camera size={64} strokeWidth={1.2} />
          </div>
          <h3 className="text-on font-semibold text-xl mb-4 tracking-tight">
            {tScan("desktopTitle")}
          </h3>
          <p className="text-on-secondary text-lg max-w-sm mb-12 font-medium leading-relaxed">
            {tScan("desktopDesc")}
          </p>
          <Button
            size="lg"
            onClick={onStartCamera}
            className="h-16 px-12 text-xl"
            leftIcon={<Camera size={20} />}
          >
            {tScan("startCamera")}
          </Button>
          {onManualCode && <ManualCodeEntry onSubmit={onManualCode} />}
        </div>
      )}

      {scannerError && (
        <ScanCameraError
          message={scannerError}
          onRetry={onRestartCamera}
          onManualCode={onManualCode}
        >
          {storageContext && (
            <div className="mb-10">
              <StorageContextBadge
                context={storageContext}
                onClear={onClearStorageContext}
                onPanel
              />
            </div>
          )}
        </ScanCameraError>
      )}

      {!scannerError && isCameraActive && (
        <div className="absolute inset-x-0 bottom-0 z-20 pointer-events-none flex flex-col items-center pb-8 px-4">
          <div className="flex flex-col items-center gap-4 animate-in fade-in slide-in-from-bottom-2 duration-1000">
            {/* One backing for both lines: the video behind can be any brightness. */}
            <div className="flex flex-col items-center gap-2 rounded-3xl border border-white/10 bg-black/60 px-6 py-4 text-center text-xs font-medium uppercase text-white shadow-lg backdrop-blur-xl">
              <p data-testid="scan-instructions" className="tracking-[0.3em]">
                {tScan("aimAtCode")}
              </p>
              <p className="flex items-center gap-2 tracking-widest">
                <Info size={12} />
                {tScan("supportedFormatsHint")}
              </p>
            </div>
            {onManualCode && <TypeCodeFromCamera onCode={onManualCode} />}
          </div>
        </div>
      )}

      {/* Last in the tree: it shares `z-50` with the two overlays above, and
          between equals the later element paints on top. */}
      {lookupFailure && (
        <div
          role="alert"
          data-testid="scan-lookup-failure"
          className="absolute inset-x-0 top-0 z-50 m-3 flex flex-col gap-2 rounded-xl border border-red-200 bg-surface-card p-4 text-left shadow-lg"
        >
          <p className="font-mono text-sm font-semibold text-on break-all">
            {lookupFailure.code}
          </p>
          <p className="text-sm text-on-secondary">{lookupFailure.message}</p>
          <div className="flex flex-wrap gap-2">
            {lookupFailure.onAdd && (
              <Button size="sm" onClick={lookupFailure.onAdd}>
                {tScan("items:addProduct")}
              </Button>
            )}
            {lookupFailure.onSearch && (
              <Button
                size="sm"
                variant={lookupFailure.onAdd ? "outline" : "primary"}
                onClick={lookupFailure.onSearch}
              >
                {lookupFailure.searchLabel ?? tScan("searchForCode")}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={onDismissLookupFailure}
            >
              {tScan("common:actions.close")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
