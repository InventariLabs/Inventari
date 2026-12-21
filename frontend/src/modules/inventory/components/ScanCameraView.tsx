import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  X,
  Camera,
  Zap,
  ZapOff,
  RefreshCcw,
  Info,
  Keyboard,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import { Input } from "@/components/ui/Input";
import { DynamicIcon } from "@/components/ui/DynamicIcon";
import { ScannerReadyHint } from "@/components/ui/ScannerReadyHint";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/utils";
import { useTorchAvailable } from "@/module-sdk";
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

/**
 * Typing a barcode instead of scanning it. Reachable from every state where
 * the camera is not delivering codes — including the error overlay, which
 * must not cover the only copy of this field and leave a phone user stuck.
 */
function ManualCodeEntry({
  onSubmit,
  inSheet = false,
}: {
  onSubmit: (code: string) => void;
  /** Opened on purpose from the running camera: focus the field at once. */
  inSheet?: boolean;
}) {
  const { t: tScan } = useTranslation(["scan", "common"]);
  const [value, setValue] = useState("");
  const [emptySubmitted, setEmptySubmitted] = useState(false);
  // A USB scanner at a desktop types into the field without a click first; on
  // a phone the focus would open a keyboard over the camera.
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (isDesktop || inSheet) inputRef.current?.focus();
  }, [isDesktop, inSheet]);

  const submit = () => {
    const code = value.trim();
    if (!code) {
      setEmptySubmitted(true);
      inputRef.current?.focus();
      return;
    }
    onSubmit(code);
    setValue("");
  };

  return (
    <div className={inSheet ? "w-full" : "mt-8 w-full max-w-sm"}>
      {!inSheet && (
        <div className="flex items-center gap-2 mb-3 text-on-muted text-xs font-medium uppercase tracking-widest justify-center">
          <Keyboard size={14} />
          {tScan("manualInputLabel")}
        </div>
      )}
      <div className="flex items-start gap-2">
        <Input
          type="text"
          aria-label={tScan("manualInputLabel")}
          data-testid="manual-barcode-input"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setEmptySubmitted(false);
          }}
          error={emptySubmitted ? tScan("manualInputEmpty") : undefined}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
          placeholder={tScan("manualInputPlaceholder")}
          ref={inputRef}
        />
        <Button variant="outline" onClick={submit} className="shrink-0">
          {tScan("manualInputSubmit")}
        </Button>
      </div>
      {/* The app reads three different code spaces and told the reader which
          one it wanted only after they had submitted the wrong one. */}
      <p className="mt-2 text-xs text-on-muted text-center">
        {tScan("manualInputHint")}
      </p>
      {/* The view listens for a USB or Bluetooth scanner, so a code it reads
          needs no field at all. */}
      {/* Not on a phone, where no scanner sits beside the screen. */}
      <ScannerReadyHint className="mt-2 text-center max-md:hidden" />
    </div>
  );
}

/**
 * A code typed while the camera is running: a damaged label does not scan,
 * and the camera view held no field for it, so the only way out was to stop
 * the scanner by leaving it.
 */
function TypeCodeFromCamera({ onCode }: { onCode: (code: string) => void }) {
  const { t: tScan } = useTranslation(["scan", "common"]);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => setOpen(true)}
        className="pointer-events-auto rounded-full bg-black/40 backdrop-blur-xl border-white/10 text-white hover:bg-black/60"
        leftIcon={<Keyboard size={16} />}
      >
        {tScan("typeCode")}
      </Button>
      {open &&
        // The controls overlay is `pointer-events-none`, so the camera stays
        // reachable around its buttons; a sheet rendered inside it inherits
        // that and takes no touch. The body is outside it.
        createPortal(
          <Sheet
            open
            onClose={() => setOpen(false)}
            aria-label={tScan("typeCode")}
          >
            <SheetHeader
              title={tScan("typeCode")}
              onClose={() => setOpen(false)}
            />
            <SheetBody className="p-5">
              <ManualCodeEntry
                inSheet
                onSubmit={(code) => {
                  setOpen(false);
                  onCode(code);
                }}
              />
            </SheetBody>
          </Sheet>,
          document.body,
        )}
    </>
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
  const hasTorch = useTorchAvailable();
  const surface = cameraSurface(isCameraActive, scannerError);
  // A hardware scanner's code takes the camera's path, from any state.
  useScannerInput((code) => onManualCode?.(code), {
    enabled: Boolean(onManualCode),
  });

  return (
    // The video keeps its own shape (width fills, height follows): html5-qrcode
    // maps the decode region onto the picture assuming it is scaled, not
    // cropped, so forcing it to cover the screen sent the decoder a slice
    // that differs from what the frame shows.
    <div
      className={cn(
        "flex-1 relative overflow-hidden [&_#qr-reader>div]:!border-0 [&_#qr-reader>div]:!bg-transparent [&_canvas]:!bg-transparent",
        surface,
      )}
    >
      <div
        id="qr-reader"
        className={cn(
          "absolute inset-0 w-full h-full z-0 shadow-inner flex flex-col justify-center overflow-hidden",
          surface,
        )}
      ></div>

      {/* The aim frame: the video is centred in #qr-reader and so is the
          region html5-qrcode decodes, whose size the camera hook publishes as
          --aim-w / --aim-h. Drawn from them, the frame cannot drift from it. */}
      {!scannerError && isCameraActive && (
        <div
          data-testid="scan-aim-frame"
          className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 pointer-events-none rounded-2xl border border-white/80 w-[var(--aim-w,0px)] h-[var(--aim-h,0px)] shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
        />
      )}

      {/* HUD: Top Controls */}
      <div className="absolute top-6 left-0 right-0 z-30 px-6 flex items-start justify-between pointer-events-none">
        <div className="flex flex-col gap-3 pointer-events-auto">
          <Button
            variant="secondary"
            size="icon"
            onClick={onBack}
            className="rounded-full bg-black/40 backdrop-blur-xl border-white/10 text-white hover:bg-black/60"
            aria-label={tScan("common:a11y.goBack")}
          >
            <X size={24} />
          </Button>
        </div>

        {/* Storage Context Bubble. Only while the viewfinder is the surface:
            a panel below covers it whole, and carries the badge itself. */}
        {storageContext && isCameraActive && !scannerError && (
          <StorageContextBadge
            context={storageContext}
            onClear={onClearStorageContext}
          />
        )}

        {hasTorch && (
          <div className="flex flex-col gap-3 pointer-events-auto">
            <Button
              variant="secondary"
              size="icon"
              onClick={onToggleTorch}
              aria-label={tScan(isTorchOn ? "torchOff" : "torchOn")}
              className={`rounded-full backdrop-blur-xl border-white/10 transition-all ${
                isTorchOn
                  ? "bg-amber-400 text-black shadow-lg shadow-amber-400/20"
                  : "bg-black/40 text-white"
              }`}
            >
              {isTorchOn ? (
                <Zap size={24} fill="currentColor" />
              ) : (
                <ZapOff size={24} />
              )}
            </Button>
          </div>
        )}
      </div>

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

      {/* Error Overlay */}
      {scannerError && (
        <div
          data-testid="scan-camera-error"
          className="absolute inset-0 z-50 bg-surface-card/95 backdrop-blur-xl flex flex-col items-center overflow-y-auto [&>*]:shrink-0 [justify-content:safe_center] p-10 text-center animate-in fade-in"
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
          <div className="w-20 h-20 bg-red-50 text-red-500 rounded-xl flex items-center justify-center mb-6 shadow-sm">
            <X size={40} />
          </div>
          <h3 className="text-on font-semibold text-2xl mb-3 leading-tight">
            {tScan("errorCamera")}
          </h3>
          <p className="text-on-secondary font-medium max-w-xs mb-3 leading-relaxed">
            {scannerError}
          </p>
          {/* Every cause above leads somewhere else — a permission, an
              address, a device — and this is the one way through that works
              for all of them. The field itself is right below. */}
          <p className="text-on-muted text-sm max-w-xs mb-10 leading-relaxed">
            {tScan("errorCameraManualHint")}
          </p>
          <Button
            variant="outline"
            size="lg"
            onClick={onRestartCamera}
            className="h-14 px-10 rounded-2xl border"
            leftIcon={<RefreshCcw size={20} />}
          >
            {tScan("retry")}
          </Button>
          {onManualCode && <ManualCodeEntry onSubmit={onManualCode} />}
        </div>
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
