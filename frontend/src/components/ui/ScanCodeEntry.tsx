import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Keyboard } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ScannerReadyHint } from "@/components/ui/ScannerReadyHint";
import {
  Sheet,
  SheetBody,
  SheetHeader,
  type SheetZTier,
} from "@/components/ui/Sheet";
import { useMediaQuery } from "@/hooks/useMediaQuery";

/**
 * Typing a barcode instead of scanning it. Reachable from every state where
 * the camera is not delivering codes — including the error overlay, which
 * must not cover the only copy of this field and leave a phone user stuck.
 */
export function ManualCodeEntry({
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
    <div className={inSheet ? "w-full" : "mt-5 md:mt-8 w-full max-w-sm"}>
      {!inSheet && (
        <div className="flex items-center gap-2 mb-3 text-on-muted text-xs font-medium uppercase tracking-widest justify-center max-md:normal-case max-md:tracking-normal">
          <Keyboard size={14} />
          {tScan("manualInputLabel")}
        </div>
      )}
      <div className="flex items-start gap-2">
        <Input
          type="text"
          // A code is typed as it is printed: nothing capitalised, corrected
          // or marked as a spelling mistake.
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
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
      <ScannerReadyHint className="mt-2 text-center" />
    </div>
  );
}

/**
 * A code typed while the camera is running: a damaged label does not scan,
 * and the camera view held no field for it, so the only way out was to stop
 * the scanner by leaving it.
 */
export function TypeCodeFromCamera({
  onCode,
  zIndex,
}: {
  onCode: (code: string) => void;
  /** The layer of the camera it opens over. */
  zIndex?: SheetZTier;
}) {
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
            zIndex={zIndex}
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
