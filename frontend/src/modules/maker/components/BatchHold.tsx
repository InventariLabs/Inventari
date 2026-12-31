import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Textarea } from "@/components/ui/Textarea";
import { useCanManage } from "@/hooks/useCanWrite";
import { extractApiError } from "@/lib/errors";
import { useOutputBatchStatus } from "@/modules/maker/hooks/useBatches";
import { HELD, runBatches } from "@/modules/maker/lib/runBatches";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** A run's batch that is not to be used as it stands. */
export function BatchStatusNote({
  status,
}: {
  status: string | null | undefined;
}) {
  const { t } = useTranslation("maker");
  if (!status || status === "active") return null;
  if (HELD.has(status))
    return (
      <Badge variant="warning">
        {status === "held"
          ? t("batches.card.state.held")
          : t("batches.card.state.quarantined")}
      </Badge>
    );
  if (status === "expired")
    return <Badge variant="danger">{t("batches.card.expired")}</Badge>;
  return <Badge variant="danger">{t("batches.card.recalled")}</Badge>;
}

/**
 * Holding a run's output and releasing it, the manager's call. The page places
 * the two actions; `dialog` asks why before a hold.
 */
export function useBatchHold(order: ProductionOrder) {
  const { t } = useTranslation("maker");
  const canManage = useCanManage("maker");
  const { hold, release } = useOutputBatchStatus(order.id);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const batches = runBatches(order);
  const anyHeld = batches.some((batch) => HELD.has(batch.status));
  const allHeld = batches.every((batch) => HELD.has(batch.status));

  async function putOnHold() {
    await hold.mutateAsync(reason.trim());
    setAsking(false);
    setReason("");
    toast.success(t("batches.card.heldToast", { count: batches.length }));
  }

  function releaseHeld() {
    const released = batches.filter((batch) => HELD.has(batch.status)).length;
    release.mutate(undefined, {
      onSuccess: () =>
        toast.success(t("batches.card.releasedToast", { count: released })),
      onError: (err) =>
        toast.error(extractApiError(err, t("batches.card.holdFailed"))),
    });
  }

  return {
    canHold: canManage && !allHeld,
    canRelease: canManage && anyHeld,
    holding: hold.isPending,
    releasing: release.isPending,
    ask: () => setAsking(true),
    release: releaseHeld,
    dialog: (
      <ConfirmDialog
        open={asking}
        title={t("batches.card.holdTitle", { count: batches.length })}
        message={t("batches.card.holdMessage")}
        confirmLabel={t("batches.card.hold")}
        cancelLabel={t("create.cancel")}
        confirmDisabled={reason.trim() === ""}
        errorFallback={t("batches.card.holdFailed")}
        onConfirm={putOnHold}
        onCancel={() => {
          setAsking(false);
          setReason("");
        }}
        variant="default"
      >
        <Textarea
          label={t("batches.card.holdReason")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={2}
          required
          data-testid="maker-hold-reason"
        />
      </ConfirmDialog>
    ),
  };
}
