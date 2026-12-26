import { useState } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { ProductSearchResult } from "@/modules/warehouse/api/documents";
import type { ScannedProduct } from "./findScannedProduct";
import type { ScannedLot } from "./receiveDraft";

/**
 * A carton's code names no product, so what it said waits here for the one the
 * person picks. That product takes the code's lot and date, and its count is
 * left for the person to type: the code does not say how many the pack holds.
 */
export function useCartonCode(
  onSelect: (
    product: ProductSearchResult,
    lot?: ScannedLot,
    oneMore?: boolean,
  ) => void,
) {
  const [carton, setCarton] = useState<ScannedProduct | null>(null);
  return {
    carton,
    keepCarton: setCarton,
    dropCarton: () => setCarton(null),
    selectProduct: (
      product: ProductSearchResult,
      lot?: ScannedLot,
      oneMore?: boolean,
    ) => {
      setCarton(null);
      onSelect(
        product,
        carton
          ? {
              batchNumber: "",
              expiryDate: "",
              ...(lot ?? carton.lot),
              countUnknown: true,
            }
          : lot,
        oneMore,
      );
    },
  };
}

export function CartonNotice({
  code,
  onDismiss,
}: {
  code: string;
  onDismiss: () => void;
}) {
  const { t } = useTranslation(["warehouse", "common"]);
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-lg bg-surface-raised px-3 py-2"
    >
      <p className="min-w-0 flex-1 text-sm text-on-warning [overflow-wrap:anywhere]">
        {t("receive.cartonCode", { code })}
      </p>
      <Button
        type="button"
        variant="ghost"
        size="iconSm"
        aria-label={t("common:actions.close")}
        title={t("common:actions.close")}
        onClick={onDismiss}
      >
        <X size={14} aria-hidden="true" />
      </Button>
    </div>
  );
}
