import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScanLine } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { labelsApi } from "@/lib/api/labels";
import { scanLookupError } from "@/module-sdk";

interface StorageScanFieldProps {
  /**
   * Return `false` when the scanned location cannot be used (a move destination, say)
   * so the field keeps what was scanned.
   */
  onSelect: (id: string, code: string) => boolean | void;
}

/**
 * A location label is scanned here; a typed short code works too, for a label not yet
 * printed.
 */
export function StorageScanField({ onSelect }: StorageScanFieldProps) {
  const { t } = useTranslation(["locations"]);
  const [scan, setScan] = useState("");
  const [isScanning, setIsScanning] = useState(false);

  const accept = (id: string, code: string) => {
    if (onSelect(id, code) === false) return;
    setScan("");
  };

  const handleScan = async () => {
    const code = scan.trim();
    if (!code || isScanning) return;
    setIsScanning(true);
    try {
      // The label lookup resolves a typed short code as well as a scanned label.
      const view = await labelsApi.scan(code);
      if (view.location?.id) {
        accept(view.location.id, code);
        return;
      }
      toast.error(t("locations:tree.scanNotLocation", { code }));
    } catch (error) {
      toast.error(
        scanLookupError(error, t("locations:tree.scanNotFound", { code }), t),
      );
    } finally {
      setIsScanning(false);
    }
  };

  return (
    <div className="flex gap-2">
      <Input
        leftIcon={<ScanLine size={16} />}
        aria-label={t("locations:tree.scanPlaceholder")}
        placeholder={t("locations:tree.scanPlaceholder")}
        value={scan}
        onChange={(event) => setScan(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void handleScan();
        }}
      />
      <Button
        type="button"
        variant="secondary"
        size="icon"
        aria-label={t("locations:tree.scanAction")}
        onClick={() => void handleScan()}
        disabled={!scan.trim() || isScanning}
      >
        <ScanLine size={18} />
      </Button>
    </div>
  );
}
