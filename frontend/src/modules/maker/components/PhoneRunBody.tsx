import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FieldRow, FoldRow, LinkRow, RecordFrame } from "@/module-sdk";
import { OrderStockMoves } from "@/modules/maker/components/OrderStockMoves";
import { OutputBatchCard } from "@/modules/maker/components/OutputBatchCard";
import { ProductionOrderStats } from "@/modules/maker/components/ProductionOrderStats";
import { RunAttachmentsSection } from "@/modules/maker/components/RunAttachmentsSection";
import { RunCoverageCard } from "@/modules/maker/components/RunCoverageCard";
import { RunNotesCard } from "@/modules/maker/components/RunNotesCard";
import { RunPortions } from "@/modules/maker/components/RunPortions";
import { RunSteps } from "@/modules/maker/components/RunSteps";
import { isClosedRun } from "@/modules/maker/lib/closedRun";
import { useCanWrite } from "@/hooks/useCanWrite";
import { formatDateTime } from "@/utils/helpers";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/**
 * A run on a phone: its figures and what went into it first, then what there
 * is to do or read more rarely, each behind one row.
 */
export function PhoneRunBody({
  order,
  canWrite,
  materials,
  cancelReason,
}: {
  order: ProductionOrder;
  canWrite: boolean;
  materials: ReactNode;
  cancelReason: ReactNode;
}) {
  const underWay = order.status === "IN_PROGRESS";
  return (
    <>
      <ProductionOrderStats order={order} />
      <RunCoverageCard order={order} />
      {materials}
      {underWay && <RunSteps order={order} canWrite={canWrite} />}
      {cancelReason}
      <OutputBatchCard order={order} />
      <RarelyRead order={order} canWrite={canWrite} />
    </>
  );
}

/** One frame of rows: the ready part, the records and what the run made. */
function RarelyRead({
  order,
  canWrite,
}: {
  order: ProductionOrder;
  canWrite: boolean;
}) {
  const { t } = useTranslation("maker");
  const canMoveStock = useCanWrite("items");
  const underWay = order.status === "IN_PROGRESS";
  const canPutAside = canWrite && canMoveStock;
  return (
    <RecordFrame>
      {underWay && (
        <FoldRow
          title={canPutAside ? t("progress.partRow") : t("progress.portions")}
          hint={canPutAside ? t("progress.partRowHint") : undefined}
          defaultOpen={(order.portions ?? []).length > 0}
          data-testid="maker-run-part"
        >
          <RunPortions order={order} canWrite={canWrite} />
        </FoldRow>
      )}
      <FoldRow
        title={t("progress.recordsFold")}
        hint={order.notes ?? undefined}
        data-testid="maker-run-records"
      >
        <RunNotesCard order={order} canWrite={canWrite} />
        <OrderStockMoves orderId={order.id} />
        <RunAttachmentsSection orderId={order.id} />
      </FoldRow>
      {order.produced_item_id && (
        <LinkRow
          title={t("detail.producedItem")}
          hint={order.produced_item_name ?? order.output_template_name ?? "—"}
          to={`/inventory/items/${encodeURIComponent(order.produced_item_id)}`}
          data-testid="maker-detail-produced-item-link"
        />
      )}
      {/* A closed run says it among its figures. */}
      {!isClosedRun(order.status) && (
        <dl>
          <FieldRow label={t("detail.card.created")}>
            {formatDateTime(order.created_at)}
          </FieldRow>
        </dl>
      )}
    </RecordFrame>
  );
}
