import { useMemo } from "react";
import { useDebounce } from "@/module-sdk";
import { queryKeys } from "@/hooks/queries/keys";
import { useModuleQuery } from "@/hooks/queries/useModuleQuery";
import {
  putawayApi,
  type PutawayPreviewLine,
  type PutawayPreviewLineInput,
} from "@/modules/warehouse/api/putaway";
import {
  typedAmount,
  type ReceiveDraftLine,
} from "@/modules/warehouse/components/receive/receiveDraft";
import { typedDecimal } from "@/utils/formatters";

/** How long the sheet rests before the planner is asked about it. */
const PREVIEW_DEBOUNCE_MS = 350;

interface PlanRequestEntry {
  key: string;
  input: PutawayPreviewLineInput;
}

/**
 * Where the receive sheet's lines will land, by the server's planner. Rows
 * without a product or a count are left out; debounced so typing is not one
 * request per keystroke.
 */
export function useReceiptPlan(
  lines: ReceiveDraftLine[],
  targetLocationId: string | null,
) {
  const request = useMemo(() => {
    const entries: PlanRequestEntry[] = [];
    for (const line of lines) {
      const quantity = typedAmount(line.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) continue;
      if (!line.productTemplateId && !line.itemId) continue;
      entries.push({
        key: line.key,
        input: {
          item_id: line.itemId,
          product_template_id: line.productTemplateId,
          quantity: typedDecimal(line.quantity),
          uom_id: line.uomId,
          target_location_id: line.targetLocationId,
          batch_number: line.batchNumber.trim() || null,
        },
      });
    }
    return { entries, inputs: entries.map((entry) => entry.input) };
  }, [lines]);

  const settled = useDebounce(request, PREVIEW_DEBOUNCE_MS);

  const query = useModuleQuery<PutawayPreviewLine[]>("warehouse", {
    queryKey: queryKeys.documents.putawayPreview(
      targetLocationId,
      JSON.stringify(settled.inputs),
    ),
    queryFn: () =>
      putawayApi.previewReceiptPlan(targetLocationId!, settled.inputs),
    extraEnabled: Boolean(targetLocationId) && settled.inputs.length > 0,
    // Retrying on every focus would hide the failure behind churn.
    retry: false,
    staleTime: 10_000,
  });

  const plansByKey = useMemo(() => {
    const plans = new Map<string, PutawayPreviewLine>();
    (query.data ?? []).forEach((plan, index) => {
      const entry = settled.entries[index];
      if (entry) plans.set(entry.key, plan);
    });
    return plans;
  }, [query.data, settled.entries]);

  return {
    plansByKey,
    /** A plan is being recomputed; the previous one is still on screen. */
    isFetching: query.isFetching,
    error: query.error,
  };
}
