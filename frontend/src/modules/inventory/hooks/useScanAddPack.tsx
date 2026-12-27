import { useState } from "react";

import { useIsHomeProfile } from "@/module-sdk";
import { ScannedPack } from "@/modules/inventory/components/packs/ScannedPack";
import type { LabelScanView, ScannedTemplate } from "@/types";

/**
 * The product a scan can add another pack of, or null when the full form has
 * something to ask: a product never kept here has no category or place yet,
 * and a pack has no field for a batch.
 */
function packProductOf(scan: LabelScanView | null): ScannedTemplate | null {
  const product = scan?.stock_summary?.template;
  if (!product?.id || !product.uom_id) return null;
  if (scan?.message_key === "scan:result.notInStock") return null;
  return scan?.lot_name || scan?.lot_unclear ? null : product;
}

/**
 * Another pack of the scanned product, as on a home's product card. A business
 * keeps the full form, which asks for what a pack leaves out.
 */
export function useScanAddPack(
  scanned: LabelScanView | null,
  /** The place chosen for everything scanned now, or "". */
  scanningPlaceId: string,
  onAdded: () => void,
) {
  const home = useIsHomeProfile();
  const [adding, setAdding] = useState(false);
  const product = home ? packProductOf(scanned) : null;
  const close = () => setAdding(false);

  return {
    /** Whether adding the scanned product asks for a pack alone. */
    addsPack: product !== null,
    open: () => setAdding(true),
    close,
    form: adding && product && (
      <ScannedPack
        product={product}
        expiry={scanned?.expiry_date}
        scanningPlaceId={scanningPlaceId}
        onClose={close}
        onAdded={() => {
          close();
          onAdded();
        }}
      />
    ),
  };
}
