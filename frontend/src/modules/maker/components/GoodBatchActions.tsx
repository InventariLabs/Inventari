import { useImperativeHandle, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useUpdateProductionOrder } from "@/modules/maker/hooks/useProduction";
import { startPath } from "@/modules/maker/lib/startPath";
import type { RunActionHandle } from "@/modules/maker/lib/runActionHandle";
import type { ProductionOrder } from "@/modules/maker/types/maker";

export interface GoodBatchHandle extends RunActionHandle {
  toggleGood: () => void;
}

/**
 * What a closed run offers the cook: marking it as an especially good one, and
 * making it again (`open`). A run from ingredients repeats from what this one
 * put in, following the meat on the scale; a run sized by its output repeats at
 * the quantity its ingredients were counted from.
 */
export function GoodBatchActions({
  order,
  handle,
}: {
  order: ProductionOrder;
  handle: Ref<GoodBatchHandle>;
}) {
  const { t } = useTranslation("maker");
  const navigate = useNavigate();
  const update = useUpdateProductionOrder(t("detail.saveFailed"));
  useImperativeHandle(handle, () => ({
    open: () => navigate(startPath({ again: order.id })),
    toggleGood: () =>
      update.mutate({
        orderId: order.id,
        data: { good_batch: !(order.good_batch ?? false) },
      }),
  }));
  return null;
}
