import { useEffect, useState } from "react";
import type { IngredientBatchQuery } from "@/modules/maker/api/batches";
import { useIngredientBatches } from "@/modules/maker/hooks/useBatches";
import {
  lotChoicesPayload,
  shortChoices,
  type BatchChoices,
} from "@/modules/maker/lib/batchChoice";

/**
 * The batches a run's ingredients come from: the server's plan, the person's
 * picks, and what the run is told to take. A change of the run itself (product,
 * quantity, place) asks a new plan and forgets the picks made against the old
 * one.
 */
export function useBatchChoice(query: IngredientBatchQuery | null) {
  const plansQuery = useIngredientBatches(query);
  const [choices, setChoices] = useState<BatchChoices>({});
  const queryKey = query ? JSON.stringify(query) : "";
  useEffect(() => {
    setChoices({});
  }, [queryKey]);

  const plans = query ? (plansQuery.data?.ingredients ?? []) : [];

  function choose(templateId: string, lotId: string) {
    setChoices((current) => {
      const next = { ...current };
      if (lotId) next[templateId] = lotId;
      else delete next[templateId];
      return next;
    });
  }

  return {
    plans,
    choices,
    choose,
    /** Ingredients whose chosen batch cannot give what the run needs. */
    short: shortChoices(plans, choices),
    payload: lotChoicesPayload(plans, choices),
    /** The plans are still of the run as it was before it changed. */
    isStale: plansQuery.isPlaceholderData,
    isError: plansQuery.isError,
    error: plansQuery.error,
    refetch: plansQuery.refetch,
  };
}

export type BatchChoice = ReturnType<typeof useBatchChoice>;
