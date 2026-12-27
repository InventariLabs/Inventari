import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Camera, ScanLine } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ScanCameraPanel } from "@/components/ui/ScanCameraPanel";
import { useScanCamera } from "@/hooks/useScanCamera";
import { useScannerInput } from "@/hooks/useScannerInput";

/**
 * One field for a code read off a label: typed, sent by a hardware scanner, or
 * read by the camera. The screen using it answers the code itself.
 */
export default function ScanField({
  prompt,
  disabled = false,
  onCode,
  startsWithCamera = false,
  alreadyRead,
  onCameraChange,
  children,
  ...overCamera
}: {
  prompt: string;
  disabled?: boolean;
  onCode: (code: string) => void;
  /**
   * The camera was already open on another screen, and the work goes on from
   * there.
   */
  startsWithCamera?: boolean;
  /** The code that camera read last. See `useScanCamera`. */
  alreadyRead?: string | null;
  onCameraChange?: (open: boolean) => void;
  /** What a phone says over the open camera; see `ScanCameraPanel`. */
  children?: ReactNode;
  actions?: ReactNode;
  status?: ReactNode;
}) {
  const { t } = useTranslation("warehouse");
  const [code, setCode] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  // After the first paint: opened together with the sheet this field is in, the
  // full-screen camera would be drawn under it.
  useEffect(() => {
    if (startsWithCamera) setCameraOpen(true);
  }, [startsWithCamera]);
  const camera = useScanCamera({
    open: cameraOpen,
    alreadyRead,
    onCodeScanned: onCode,
  });
  const showCamera = (open: boolean) => {
    if (open) camera.restartCamera();
    else camera.setIsCameraActive(false);
    setCameraOpen(open);
    onCameraChange?.(open);
  };
  // A hardware scanner types into whatever has the focus and presses Enter.
  useScannerInput(
    (scanned) => {
      setCode("");
      onCode(scanned);
    },
    { enabled: !disabled },
  );

  return (
    <div className="space-y-2">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!code.trim()) return;
          onCode(code.trim());
          setCode("");
        }}
      >
        <Input
          label={prompt}
          labelClassName="sr-only"
          placeholder={prompt}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          leftIcon={<ScanLine size={16} />}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          disabled={disabled}
          data-scanner-input=""
          data-scanner-whole=""
        />
      </form>
      <Button
        variant="outline"
        size="lg"
        className="w-full"
        leftIcon={<Camera size={16} />}
        aria-pressed={cameraOpen}
        onClick={() => showCamera(!cameraOpen)}
      >
        {cameraOpen ? t("scan.close") : t("scan.open")}
      </Button>
      <ScanCameraPanel
        open={cameraOpen}
        scannerError={camera.scannerError}
        isCameraActive={camera.isCameraActive}
        isTorchOn={camera.isTorchOn}
        onRetry={camera.restartCamera}
        onToggleTorch={camera.toggleTorch}
        onClose={() => showCamera(false)}
        onManualCode={onCode}
        {...overCamera}
      >
        {children}
      </ScanCameraPanel>
    </div>
  );
}
