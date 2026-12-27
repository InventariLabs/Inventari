import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { usePackingStepShown } from "@/modules/warehouse/components/packing/DocumentPackingStep";
import { PACKING_HASH } from "@/modules/warehouse/components/packing/packingHash";
import type { WarehouseDocument } from "@/modules/warehouse/types";

/**
 * How a confirmed document is completed from its page. A picked dispatch goes
 * through the Pack step (it carries carrier and tracking number) once no
 * picking session is open over it; every other document opens the execution
 * panel.
 */
export function useExecuteDoor(
  doc: WarehouseDocument | undefined,
  executionOpen: boolean,
  setExecutionOpen: (open: boolean) => void,
) {
  const navigate = useNavigate();
  const packed = usePackingStepShown(doc);
  const execute = useCallback(() => {
    if (packed) navigate({ hash: PACKING_HASH }, { replace: true });
    else setExecutionOpen(true);
  }, [packed, navigate, setExecutionOpen]);
  // The panel never opens beside the Pack step it would duplicate.
  return { execute, panelOpen: executionOpen && !packed };
}
