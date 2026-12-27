import { useId, useImperativeHandle, useState } from "react";
import { useTranslation } from "react-i18next";
import { Undo2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { useReverseProduction } from "@/modules/maker/hooks/useProduction";
import type { RunActionProps } from "@/modules/maker/lib/runActionHandle";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/**
 * "Undo run" on a completed run, behind a question. The run stays on record:
 * the ingredients return to where they were taken from and the output leaves
 * its location. It is the manager's call, and a writer who cannot do it is told
 * why.
 */
export function ReverseRunAction({
  order,
  handle,
  headless,
}: RunActionProps & {
  order: ProductionOrder;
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
      {!headless && (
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
        // The refusal names why (what the run made has been used) and shows
        // inside the dialog; the fallback is for a failure without a sentence
        // of its own.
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
