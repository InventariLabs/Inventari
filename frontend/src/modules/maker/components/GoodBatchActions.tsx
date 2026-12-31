import { useImperativeHandle, useMemo, useState, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useUpdateProductionOrder } from "@/modules/maker/hooks/useProduction";
import { ProductionCreateSheet } from "@/modules/maker/components/ProductionCreateSheet";
import { referenceOf } from "@/modules/maker/lib/madeAgain";
import type { RunActionHandle } from "@/modules/maker/lib/runActionHandle";
import type { PreselectedProduct } from "@/modules/maker/hooks/useProductionSheet";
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
  const [again, setAgain] = useState(false);
  // Stable while the sheet is open: the form reads a new object as a new
  // product picked.
  const like = useMemo<PreselectedProduct>(() => {
    const reference = referenceOf(order);
    return {
      output_template_id: order.output_template_id,
      name: order.output_template_name ?? "",
      recipe_id: order.recipe_id ?? null,
      ...(reference
        ? { like: reference }
        : { quantity: String(Number(order.planned_qty)) }),
    };
  }, [order]);
  useImperativeHandle(handle, () => ({
    open: () => setAgain(true),
    toggleGood: () =>
      update.mutate({
        orderId: order.id,
        data: { good_batch: !(order.good_batch ?? false) },
      }),
  }));

  // Mounted only when asked: the form reads locations and estimates.
  return (
    again && (
      <ProductionCreateSheet
        open
        onClose={() => setAgain(false)}
        onSuccess={(orderId) => {
          setAgain(false);
          navigate(`/maker/production/${orderId}`);
        }}
        preselectedProduct={like}
      />
    )
  );
}
