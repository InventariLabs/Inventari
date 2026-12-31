import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { useConfirm } from "@/hooks/useConfirm";
import { useCompleteStockTakeFlow } from "@/modules/stock_takes/hooks/useCompleteStockTakeFlow";
import {
  useCancelStockTake,
  useDeleteStockTake,
} from "@/modules/stock_takes/hooks/useStockTakes";
import type {
  StockTake,
  StockTakeItem,
} from "@/modules/stock_takes/types/stock-takes";

interface Options {
  confirm: ReturnType<typeof useConfirm>["confirm"];
  unsavedCount: number;
  /** Finishing saves pending rows first. */
  flushPending: () => Promise<{
    lines: StockTakeItem[];
    pending: number;
  } | null>;
}

/** The ways a count ends: finished, cancelled or deleted. */
export function useCountEnding(
  id: string | undefined,
  stockTake: StockTake | undefined,
  { confirm, unsavedCount, flushPending }: Options,
) {
  const { t } = useTranslation(["stock_takes"]);
  const navigate = useNavigate();
  // Stable for useCallback deps; the result objects change every render.
  const { mutate: cancelMutate } = useCancelStockTake();
  const { mutate: deleteMutate } = useDeleteStockTake();

  const handleCancel = useCallback(async () => {
    if (
      await confirm({
        title: t("confirm.cancel.title"),
        message: t("confirm.cancel.message"),
        variant: "danger",
        confirmLabel: t("confirm.cancel.confirmLabel"),
        cancelLabel: t("confirm.cancel.cancelLabel"),
      })
    ) {
      cancelMutate(id!, {
        onSuccess: () => navigate("/inventory/stock-takes"),
      });
    }
  }, [confirm, cancelMutate, navigate, id, t]);

  const handleDelete = useCallback(async () => {
    if (
      await confirm({
        title: t("common:actions.delete"),
        message: t("confirmDelete"),
        variant: "danger",
        confirmLabel: t("common:actions.delete"),
      })
    ) {
      deleteMutate(id!, {
        onSuccess: () => navigate("/inventory/stock-takes"),
      });
    }
  }, [confirm, deleteMutate, navigate, id, t]);

  const { handleComplete, completeMutation } = useCompleteStockTakeFlow(
    id,
    stockTake?.items,
    confirm,
    unsavedCount,
    stockTake?.require_full_count ?? false,
    flushPending,
  );

  return { handleComplete, completeMutation, handleCancel, handleDelete };
}
