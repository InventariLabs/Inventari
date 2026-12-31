import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Printer } from "lucide-react";
import { FieldRow, FoldRow, RecordFrame, useCanWrite } from "@/module-sdk";
import { Button } from "@/components/ui/Button";
import { formatDate } from "@/utils/formatters";
import { BatchStatusNote } from "@/modules/maker/components/BatchHold";
import { BestBeforeDialog } from "@/modules/maker/components/BestBeforeDialog";
import { HoldNote } from "@/modules/maker/components/HoldNote";
import { runBatches } from "@/modules/maker/lib/runBatches";
import type { ProductionOrder, RunBatch } from "@/modules/maker/types/maker";

const bestBeforeOf = (batch: RunBatch) =>
  batch.best_before ? formatDate(batch.best_before) : "—";

/** The one batch of most runs: its number and its date, or the way to add it. */
function OneBatch({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  const canWriteItems = useCanWrite("items");
  const [adding, setAdding] = useState(false);
  const [batch] = runBatches(order);
  const itemId = order.produced_item_id;
  const addable =
    order.status === "COMPLETED" &&
    canWriteItems &&
    !batch.best_before &&
    Boolean(itemId);

  return (
    <dl className="divide-y divide-border">
      <FieldRow label={t("finished.number")}>
        <span className="flex flex-wrap items-center justify-end gap-2">
          <span
            className="font-semibold tabular-nums"
            data-testid="maker-output-batch-code"
          >
            {batch.lot_name}
          </span>
          <BatchStatusNote status={batch.status} />
        </span>
      </FieldRow>
      <FieldRow label={t("batches.bestBeforeLabel")}>
        {addable ? (
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<Plus size={16} aria-hidden="true" />}
            onClick={() => setAdding(true)}
            className="text-on-primary"
            data-testid="maker-add-best-before"
          >
            {t("finished.addBestBefore")}
          </Button>
        ) : (
          <span data-testid="maker-output-best-before">
            {bestBeforeOf(batch)}
          </span>
        )}
      </FieldRow>
      {adding && itemId && (
        <BestBeforeDialog
          order={order}
          itemId={itemId}
          onClose={() => setAdding(false)}
        />
      )}
    </dl>
  );
}

/** A run filed in portions has a batch each, printed one at a time too. */
function SeveralBatches({
  batches,
  onPrint,
}: {
  batches: RunBatch[];
  onPrint: (lotId: string) => void;
}) {
  const { t } = useTranslation("maker");
  return (
    <ul className="divide-y divide-border" data-testid="maker-output-batches">
      {batches.map((batch) => {
        const print = `${t("finished.printLabels")}: ${batch.lot_name}`;
        return (
          <li
            key={batch.lot_id}
            className="flex min-h-control-lg flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"
          >
            <span className="grow font-semibold text-on tabular-nums">
              {batch.lot_name}
            </span>
            <span className="text-on-muted">
              {t("batches.bestBeforeLabel")}: {bestBeforeOf(batch)}
            </span>
            <BatchStatusNote status={batch.status} />
            <Button
              variant="ghost"
              size="iconSm"
              aria-label={print}
              title={print}
              onClick={() => onPrint(batch.lot_id)}
              data-testid="maker-print-one-batch"
            >
              <Printer size={16} />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

/** What goes on the label of a closed run's output, and any hold on it. */
export function RunLabelCard({
  order,
  isPhone,
  onPrint,
}: {
  order: ProductionOrder;
  isPhone: boolean;
  onPrint: (lotId: string) => void;
}) {
  const { t } = useTranslation("maker");
  const batches = runBatches(order);
  if (batches.length === 0) return null;
  const body = (
    <div>
      {batches.length === 1 ? (
        <OneBatch order={order} />
      ) : (
        <SeveralBatches batches={batches} onPrint={onPrint} />
      )}
      {batches.map((batch) => (
        <HoldNote
          key={batch.lot_id}
          batch={batch}
          className="py-2 text-xs text-on-warning"
        />
      ))}
    </div>
  );

  if (isPhone) {
    return (
      <RecordFrame data-testid="maker-output-batch-card">
        <FoldRow
          title={t("finished.label")}
          hint={batches.map((batch) => batch.lot_name).join(", ")}
          data-testid="maker-run-label"
        >
          {body}
        </FoldRow>
      </RecordFrame>
    );
  }
  return (
    <RecordFrame
      title={t("finished.label")}
      data-testid="maker-output-batch-card"
    >
      {body}
    </RecordFrame>
  );
}
