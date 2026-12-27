import { ScanBarcode } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

/**
 * Says a USB or Bluetooth scanner works here; render only where `useScannerInput`
 * listens. Hidden on a phone: a connected scanner cannot be detected.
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
