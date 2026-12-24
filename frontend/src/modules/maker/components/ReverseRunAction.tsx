import { useId, useImperativeHandle, useState, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { Undo2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { useReverseProduction } from "@/modules/maker/hooks/useProduction";
import type { RunActionHandle } from "@/modules/maker/lib/runActionHandle";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/**
 * "Undo run" on a completed run, with the question that comes before it.
 *
 * A completed run stays on record; undoing it writes the way back beside it —
 * the ingredients return to where they were taken from, the output leaves
 * its location — the way a receipt or an issue is undone in the warehouse.
 * Undoing a run is one step, not a hand correction per ingredient and shelf,
 * even for a typo of 20 for 2. Like cancelling a draft it is the manager's call, and a writer who
 * cannot do it is told why rather than shown nothing.
 */
export function ReverseRunAction({
  order,
  handle,
}: {
  order: ProductionOrder;
  /** Given by a caller that offers the step itself: no button is drawn. */
  handle?: Ref<RunActionHandle>;
}) {
  const { t } = useTranslation("maker");
  const canManage = useCanManage("maker");
  const canWrite = useCanWrite("maker");
  // Undoing posts stock back, so the endpoint asks for items:write as well.
  const canMoveStock = useCanWrite("items");
  const [asking, setAsking] = useState(false);
  const reasonId = useId();
  const reverse = useReverseProduction();

  useImperativeHandle(handle, () => ({ open: () => setAsking(true) }));

  // Only a completed run posted anything to take back.
  if (
    order.status !== "COMPLETED" ||
    !canMoveStock ||
    (!canManage && !canWrite)
  )
    return null;

  return (
    <>
      {!handle && (
        <>
          <Button
            variant="outline"
            leftIcon={<Undo2 size={16} />}
            disabled={!canManage || reverse.isPending}
            aria-describedby={canManage ? undefined : reasonId}
            onClick={() => setAsking(true)}
            data-testid="maker-detail-reverse-button"
          >
            {t("detail.reverse")}
          </Button>
          {!canManage && (
            <p
              id={reasonId}
              className="order-last basis-full text-xs text-on-secondary"
            >
              {t("detail.reverseNeedsManager")}
            </p>
          )}
        </>
      )}
      <ConfirmDialog
        open={asking}
        title={t("detail.reverseConfirm.title")}
        message={t("detail.reverseConfirm.description")}
        confirmLabel={t("detail.reverseConfirm.confirm")}
        cancelLabel={t("create.cancel")}
        variant="danger"
        // The refusal names why — what the run made has been used — and is
        // shown inside the dialog; the fallback is for a failure without a
        // sentence of its own.
        errorFallback={t("detail.reverseFailed")}
        onConfirm={async () => {
          await reverse.mutateAsync(order.id);
          setAsking(false);
          toast.success(t("detail.reverseSuccess"));
        }}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}
