import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCcw, X, Zap, ZapOff } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ManualCodeEntry } from "@/components/ui/ScanCodeEntry";
import { cn } from "@/lib/utils";
import { useTorchAvailable } from "@/hooks/useTorchAvailable";

/**
 * The picture of a full-screen camera and the frame over the part of it that
 * is read. The video keeps its own shape (width fills, height follows):
 * html5-qrcode maps the decode region onto the picture assuming it is scaled,
 * not cropped, so forcing it to cover the screen sent the decoder a slice
 * that differs from what the frame shows.
 */
export function ScanViewfinder({
  aiming,
  surface = "bg-black",
  style,
}: {
  /** The camera is wanted and has not refused: the frame is drawn. */
  aiming: boolean;
  surface?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      style={style}
      className="absolute inset-0 [&_#qr-reader>div]:!border-0 [&_#qr-reader>div]:!bg-transparent [&_canvas]:!bg-transparent"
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
      {aiming && (
        <div
          data-testid="scan-aim-frame"
          className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 pointer-events-none rounded-2xl border border-white/80 w-[var(--aim-w,0px)] h-[var(--aim-h,0px)] shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
        />
      )}
    </div>
  );
}

/** The controls over the picture: the way out, a badge between, the torch. */
export function ScanTopControls({
  onClose,
  closeLabel,
  isTorchOn,
  onToggleTorch,
  className,
  children,
}: {
  onClose: () => void;
  closeLabel: string;
  isTorchOn: boolean;
  onToggleTorch: () => void;
  className?: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation("scan");
  const hasTorch = useTorchAvailable();
  return (
    <div
      className={cn(
        "absolute top-6 left-0 right-0 z-30 px-6 flex items-start justify-between pointer-events-none",
        className,
      )}
    >
      <Button
        variant="secondary"
        size="icon"
        onClick={onClose}
        className="pointer-events-auto rounded-full bg-black/40 backdrop-blur-xl border-white/10 text-white hover:bg-black/60"
        aria-label={closeLabel}
      >
        <X size={24} />
      </Button>
      {children}
      {hasTorch && (
        <Button
          variant="secondary"
          size="icon"
          onClick={onToggleTorch}
          aria-label={t(isTorchOn ? "torchOff" : "torchOn")}
          className={cn(
            "pointer-events-auto rounded-full backdrop-blur-xl border-white/10 transition-all",
            isTorchOn
              ? "bg-amber-400 text-black shadow-lg shadow-amber-400/20"
              : "bg-black/40 text-white",
          )}
        >
          {isTorchOn ? (
            <Zap size={24} fill="currentColor" />
          ) : (
            <ZapOff size={24} />
          )}
        </Button>
      )}
    </div>
  );
}

/** The camera refused: why, another try, and the code typed by hand. */
export function ScanCameraError({
  message,
  onRetry,
  onManualCode,
  className,
  style,
  children,
}: {
  message: string;
  onRetry: () => void;
  onManualCode?: (code: string) => void;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}) {
  const { t } = useTranslation("scan");
  return (
    <div
      data-testid="scan-camera-error"
      style={style}
      className={cn(
        "absolute inset-0 z-50 bg-surface-card/95 backdrop-blur-xl flex flex-col items-center overflow-y-auto [&>*]:shrink-0 [justify-content:safe_center] p-10 text-center animate-in fade-in",
        className,
      )}
    >
      {children}
      <div className="w-20 h-20 bg-red-50 text-red-500 rounded-xl flex items-center justify-center mb-4 md:mb-6 shadow-sm">
        <X size={40} />
      </div>
      <h3 className="text-on font-semibold text-lg md:text-2xl mb-3 leading-tight md:leading-tight">
        {t("errorCamera")}
      </h3>
      <p className="text-on-secondary text-sm font-medium max-w-xs mb-3 leading-relaxed md:text-base md:leading-relaxed">
        {message}
      </p>
      {/* Every cause above leads somewhere else — a permission, an
          address, a device — and this is the one way through that works
          for all of them. The field itself is right below. */}
      {onManualCode && (
        <p className="text-on-muted text-sm max-w-xs leading-relaxed">
          {t("errorCameraManualHint")}
        </p>
      )}
      <Button
        variant="outline"
        size="lg"
        onClick={onRetry}
        className="mt-6 border md:mt-10 md:h-14 md:rounded-2xl md:px-10"
        leftIcon={<RefreshCcw size={20} />}
      >
        {t("retry")}
      </Button>
      {onManualCode && <ManualCodeEntry onSubmit={onManualCode} />}
    </div>
  );
}
