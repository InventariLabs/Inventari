import { useImperativeHandle, useMemo, useState, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Repeat, Star } from "lucide-react";
import { Button } from "@/components/ui/Button";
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
 * What a closed run offers the cook: marking it as an especially good batch,
 * and making it again like this — a run from its ingredients again from what
 * goes in, each line starting at what this batch put in and following the
 * meat on the scale; a run sized by its output again by its output, at the
 * quantity every ingredient of it was counted from.
 */
export function GoodBatchActions({
  order,
  handle,
}: {
  order: ProductionOrder;
  /** Given by a caller that offers both itself: no buttons are drawn. */
  handle?: Ref<GoodBatchHandle>;
}) {
  const { t } = useTranslation("maker");
  const navigate = useNavigate();
  const update = useUpdateProductionOrder(t("detail.saveFailed"));
  const [again, setAgain] = useState(false);
  const good = order.good_batch ?? false;
  // One object while the sheet is open: the form reads a new one as a new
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
  const toggleGood = () =>
    update.mutate({ orderId: order.id, data: { good_batch: !good } });
  useImperativeHandle(handle, () => ({
    open: () => setAgain(true),
    toggleGood,
  }));
  return (
    <>
      {!handle && (
        <>
          <Button
            variant="outline"
            aria-pressed={good}
            disabled={update.isPending}
            leftIcon={
              <Star
                size={16}
                className={good ? "fill-current text-on-warning" : undefined}
              />
            }
            onClick={toggleGood}
            data-testid="maker-detail-good-batch"
          >
            {t("goodBatch.mark")}
          </Button>
          <Button
            variant="outline"
            leftIcon={<Repeat size={16} />}
            onClick={() => setAgain(true)}
            data-testid="maker-detail-make-again"
          >
            {t("goodBatch.makeAgain")}
          </Button>
        </>
      )}
      {/* Mounted only when asked: the form reads locations and estimates
          that a closed run's page has no use for otherwise. */}
      {again && (
        <ProductionCreateSheet
          open
          onClose={() => setAgain(false)}
          onSuccess={(orderId) => {
            setAgain(false);
            navigate(`/maker/production/${orderId}`);
          }}
          preselectedProduct={like}
        />
      )}
    </>
  );
}
