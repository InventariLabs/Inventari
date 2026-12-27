import { useImperativeHandle, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Repeat, Star } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useUpdateProductionOrder } from "@/modules/maker/hooks/useProduction";
import { ProductionCreateSheet } from "@/modules/maker/components/ProductionCreateSheet";
import { referenceOf } from "@/modules/maker/lib/madeAgain";
import type {
  RunActionHandle,
  RunActionProps,
} from "@/modules/maker/lib/runActionHandle";
import type { PreselectedProduct } from "@/modules/maker/hooks/useProductionSheet";
import type { ProductionOrder } from "@/modules/maker/types/maker";

export interface GoodBatchHandle extends RunActionHandle {
  toggleGood: () => void;
}

/**
 * What a closed run offers the cook: marking it as an especially good batch,
 * and making it again. A run from ingredients repeats from what this batch put
 * in, following the meat on the scale; a run sized by its output repeats at the
 * quantity its ingredients were counted from.
 */
export function GoodBatchActions({
  order,
  handle,
  headless,
}: RunActionProps<GoodBatchHandle> & { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  const navigate = useNavigate();
  const update = useUpdateProductionOrder(t("detail.saveFailed"));
  const [again, setAgain] = useState(false);
  const good = order.good_batch ?? false;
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
  const toggleGood = () =>
    update.mutate({ orderId: order.id, data: { good_batch: !good } });
  useImperativeHandle(handle, () => ({
    open: () => setAgain(true),
    toggleGood,
  }));
  return (
    <>
      {!headless && (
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
      {/* Mounted only when asked: the form reads locations and estimates. */}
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
