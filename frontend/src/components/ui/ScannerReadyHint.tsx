import { ScanBarcode } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

/**
 * Says that a USB or Bluetooth barcode scanner can be used on this screen.
 * Render it only where `useScannerInput` is listening.
 *
 * Hidden on a phone: nothing tells the page whether a scanner is connected,
 * and someone with only a camera would go looking for one.
 */
export function ScannerReadyHint({ className }: { className?: string }) {
  const { t } = useTranslation("common");
  return (
    // The icon sits in the line of text, so a centred hint that wraps keeps
    // it beside its first word instead of at the far edge.
    <p className={cn("text-xs text-on-secondary max-md:hidden", className)}>
      <ScanBarcode
        size={12}
        className="mr-1 inline-block align-[-2px]"
        aria-hidden="true"
      />
      {t("scannerHint")}
    </p>
  );
}
