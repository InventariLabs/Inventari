import { useTranslation } from "react-i18next";
import { HELD } from "@/modules/maker/lib/runBatches";
import type { RunBatch } from "@/modules/maker/types/maker";

/**
 * A held batch's state, in the Batches list's word, and the reason typed for
 * the hold. Nothing for a batch that is not held.
 */
export function HoldNote({
  batch,
  className,
}: {
  batch: RunBatch;
  className?: string;
}) {
  const { t } = useTranslation("maker");
  if (!HELD.has(batch.status)) return null;
  const state =
    batch.status === "held"
      ? t("batches.card.state.held")
      : t("batches.card.state.quarantined");
  return (
    <p className={className} data-testid="maker-batch-hold-note">
      {batch.status_reason
        ? t("batches.card.heldBecause", {
            batch: batch.lot_name,
            state,
            reason: batch.status_reason,
          })
        : t("batches.card.heldNoReason", { batch: batch.lot_name, state })}
    </p>
  );
}
