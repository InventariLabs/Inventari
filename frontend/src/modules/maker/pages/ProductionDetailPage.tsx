import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useNavigate, useParams } from "react-router-dom";
import { ExternalLink, Hammer } from "lucide-react";
import { toast } from "sonner";
import {
  PHONE_QUERY,
  TypedSlot,
  StaleRecordNotice,
  useMediaQuery,
} from "@/module-sdk";
import { isNotFoundError } from "@/lib/errors";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { QueryError } from "@/components/ui/QueryResult";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Textarea } from "@/components/ui/Textarea";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { ClosedRun } from "@/modules/maker/components/ClosedRun";
import { RunPageActions } from "@/modules/maker/components/RunPageActions";
import { createRunHandles } from "@/modules/maker/lib/runActionHandle";
import { ProductionStatusBadge } from "@/modules/maker/components/ProductionStatusBadge";
import { RunNotesCard } from "@/modules/maker/components/RunNotesCard";
import { RunPortions } from "@/modules/maker/components/RunPortions";
import { PlannedRun } from "@/modules/maker/components/PlannedRun";
import { PlannedRunReadOnly } from "@/modules/maker/components/PlannedRunReadOnly";
import {
  RunInProgress,
  inProgressSubtitle,
} from "@/modules/maker/components/RunInProgress";
import { ProductionIngredientsTable } from "@/modules/maker/components/ProductionIngredientsTable";
import { RunCoverageCard } from "@/modules/maker/components/RunCoverageCard";
import { OrderStockMoves } from "@/modules/maker/components/OrderStockMoves";
import { OrderMissingButton } from "@/modules/maker/components/OrderMissingButton";
import { ShortageModal } from "@/modules/maker/components/ShortageModal";
import { CompleteRunDialog } from "@/modules/maker/components/CompleteRunDialog";
import { OutputBatchCard } from "@/modules/maker/components/OutputBatchCard";
import { RunAttachmentsSection } from "@/modules/maker/components/RunAttachmentsSection";
import { Disclosure } from "@/modules/shared/components/Disclosure";
import {
  useCancelProduction,
  useProductionOrder,
} from "@/modules/maker/hooks/useProduction";
import { useCompleteRun } from "@/modules/maker/hooks/useCompleteRun";
import { useOrgNow } from "@/modules/maker/hooks/useOrgNow";
import type { Moment } from "@/modules/maker/lib/runSchedule";
import { isClosedRun } from "@/modules/maker/lib/closedRun";
import { usePlannedConsumption } from "@/modules/maker/hooks/usePlannedConsumption";
import type { ProductionOrder } from "@/modules/maker/types/maker";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";

/**
 * What a run under way keeps behind its steps and ingredients: putting a ready
 * part on the shelf (open by itself once one has been put aside), and the
 * records.
 */
function UnderWay({
  order,
  canWrite,
}: {
  order: ProductionOrder;
  canWrite: boolean;
}) {
  const { t } = useTranslation("maker");
  const canMoveStock = useCanWrite("items");
  return (
    <>
      <Disclosure
        title={
          canWrite && canMoveStock
            ? t("progress.partFold")
            : t("progress.portions")
        }
        defaultOpen={(order.portions ?? []).length > 0}
        data-testid="maker-run-part"
      >
        <RunPortions order={order} canWrite={canWrite} />
      </Disclosure>
      <Disclosure
        title={t("progress.recordsFold")}
        data-testid="maker-run-records"
      >
        <RunNotesCard order={order} canWrite={canWrite} />
        <OrderStockMoves orderId={order.id} />
        <RunAttachmentsSection orderId={order.id} />
      </Disclosure>
    </>
  );
}

/**
 * What an open run's header says about it. A phone's one line has room for the
 * product alone.
 */
function openRunHeading(
  t: TFunction<"maker">,
  order: ProductionOrder | undefined,
  locale: string,
  isPhone: boolean,
  now: Moment,
): { title: string; subtitle: string } {
  const title = order?.output_template_name ?? t("detail.title");
  if (!order) return { title, subtitle: t("detail.subtitle") };
  let subtitle: string;
  if (order.status === "IN_PROGRESS") {
    subtitle = inProgressSubtitle(t, order, locale, isPhone, now);
  } else {
    const qty = formatQuantityLocalized(
      t,
      order.planned_qty,
      order.output_uom_symbol,
    );
    subtitle = order.from_ingredients
      ? t("fromIngredients.estimateSummary", { qty })
      : t("detail.plannedSummary", { qty });
  }
  return { title, subtitle };
}

/** The number the run is filed and printed under. */
function DocumentNumber({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  if (!order.number) return null;
  return (
    <p className="text-xs text-on-muted" data-testid="maker-detail-number">
      {t("detail.documentNumber", { number: order.number })}
    </p>
  );
}

/** The stock item the run's output went into. */
function ProducedItem({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  const navigate = useNavigate();
  return (
    <Card className="p-4 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="text-xs uppercase tracking-widest text-on-muted font-medium">
          {t("detail.producedItem")}
        </div>
        <p
          className="text-sm text-on-secondary mt-1 break-words"
          title={order.produced_item_id ?? undefined}
        >
          {order.produced_item_name ?? order.output_template_name ?? "—"}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        leftIcon={<ExternalLink size={14} />}
        onClick={() =>
          navigate(
            `/inventory/items/${encodeURIComponent(order.produced_item_id!)}`,
          )
        }
        data-testid="maker-detail-produced-item-link"
      >
        {t("detail.viewProducedItem")}
      </Button>
    </Card>
  );
}

export default function ProductionDetailPage() {
  const { t, i18n } = useTranslation("maker");
  const { orderId } = useParams<{ orderId: string }>();
  const { setHeader } = useModulePageHeader();
  // Taking a run back is the manager's call, as cancelling a document is. Edit,
  // Complete and Duplicate belong to the floor and stay with maker:write.
  const canManage = useCanManage("maker");
  const canWrite = useCanWrite("maker");

  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  const {
    data: order,
    isLoading,
    error,
    refetch,
  } = useProductionOrder(orderId);
  const {
    isPlanned,
    entries: plannedEntries,
    bomIsEmpty,
    shortages,
  } = usePlannedConsumption(order);
  const cancelMutation = useCancelProduction();
  const completeRun = useCompleteRun(order);
  // How the header reaches the run's last step.
  const [runHandles] = useState(createRunHandles);
  const {
    setShowConfirm: setShowCompleteConfirm,
    shortages: completeShortages,
    setShortages: setCompleteShortages,
    shortAtCreate,
  } = completeRun;

  const isPhone = useMediaQuery(PHONE_QUERY);
  const { day: orgDay, time: orgTime } = useOrgNow();
  useEffect(() => {
    // A closed run's page sets its own header.
    if (order && isClosedRun(order.status)) return;
    const { title, subtitle } = openRunHeading(
      t,
      order,
      i18n.language,
      isPhone,
      { day: orgDay, time: orgTime },
    );
    setHeader({
      title,
      subtitle,
      // On a phone nothing else says when the run is due.
      subtitleOnPhone: !!order,
      backTo: "/maker/production",
      statusBadge: order ? (
        <ProductionStatusBadge status={order.status} />
      ) : undefined,
      actions: order ? (
        <RunPageActions
          order={order}
          canManage={canManage}
          canWrite={canWrite}
          onCancel={() => setShowCancelConfirm(true)}
          handles={runHandles}
        />
      ) : undefined,
    });
  }, [
    order,
    t,
    i18n.language,
    setHeader,
    isPhone,
    orgDay,
    orgTime,
    canManage,
    canWrite,
    runHandles,
  ]);

  // A deleted order is not a failed request: "failed to load" over it sends the
  // reader looking for a fault that is not there.
  if (error && !isNotFoundError(error) && !order) {
    return <QueryError error={error} onRetry={() => void refetch()} />;
  }

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-16">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent-600 mb-4" />
        <p className="text-on-muted font-medium uppercase tracking-widest text-[10px]">
          {t("detail.loading")}
        </p>
      </div>
    );
  }

  if (!order) {
    return (
      <RecordNotFound
        title={t("detail.notFound")}
        backTo="/maker/production"
        backLabel={t("detail.back")}
      />
    );
  }

  // A trade add-on's log of the batch, after what production shows.
  const addOns = <TypedSlot name="maker_batch_extra" data={{ order }} />;

  if (isClosedRun(order.status)) {
    return (
      <div className="space-y-4 md:space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
        <ReadOnlyNotice module="maker" />
        <StaleRecordNotice error={error} onRetry={() => void refetch()} />
        <ClosedRun key={order.id} order={order} />
        {addOns}
        <DocumentNumber order={order} />
      </div>
    );
  }

  const underWay = order.status === "IN_PROGRESS";

  // The dialog waits: a refusal stays inside it with the reason as typed.
  async function handleCancel() {
    if (!order) return;
    await cancelMutation.mutateAsync({
      orderId: order.id,
      reason: cancelReason.trim() || undefined,
    });
    setShowCancelConfirm(false);
    toast.success(
      t("detail.cancelSuccess", { defaultValue: "Production cancelled" }),
    );
    setCancelReason("");
  }

  return (
    <div className="space-y-4 md:space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <ReadOnlyNotice module="maker" />
      <StaleRecordNotice error={error} onRetry={() => void refetch()} />
      {/* A run without a number is told apart by its shortened id. */}
      {!order.number && (
        <p
          className="flex items-center gap-2 font-mono text-xs text-on-muted"
          title={order.id}
        >
          <Hammer size={14} />
          {order.id.slice(0, 8)}
        </p>
      )}
      {underWay ? (
        <RunInProgress
          key={order.id}
          order={order}
          canWrite={canWrite}
          finishHandle={runHandles.finish}
        >
          <OutputBatchCard order={order} />
          {order.produced_item_id && <ProducedItem order={order} />}
          <UnderWay order={order} canWrite={canWrite} />
        </RunInProgress>
      ) : (
        <>
          {canWrite ? (
            <PlannedRun
              key={order.id}
              order={order}
              onAlreadyMade={() => setShowCompleteConfirm(true)}
            />
          ) : (
            <PlannedRunReadOnly order={order} />
          )}
          <RunCoverageCard order={order} />
          <RunNotesCard order={order} canWrite={canWrite} />
          {!canWrite && (
            <ProductionIngredientsTable
              lines={order.lines ?? []}
              planned={plannedEntries}
              isPlanned={isPlanned}
              stated={!!order.from_ingredients}
              shortages={shortages}
              shortageCount={order.shortage_count}
            />
          )}
          <RunAttachmentsSection orderId={order.id} />
        </>
      )}

      {addOns}
      <DocumentNumber order={order} />

      <CompleteRunDialog
        order={order}
        run={completeRun}
        bomIsEmpty={bomIsEmpty}
      />

      <ShortageModal
        open={completeShortages !== null}
        variant="danger"
        shortages={completeShortages ?? []}
        canConfirm={false}
        title={t("availability.completeShortage")}
        // One refusal, two facts: the run was short when created (the order
        // recorded it), or the stock has moved since. Each has its own
        // sentence, or readers look for a theft that never happened. It also
        // says why a batch recorded as already made meets the same shortage.
        hint={[
          shortAtCreate
            ? t("availability.completeShortageHintNever")
            : t("availability.completeShortageHint"),
          t("availability.completeNeedsStock"),
        ].join(" ")}
        onCancel={() => setCompleteShortages(null)}
        action={<OrderMissingButton scope={{ order_id: order.id }} />}
      />

      <ConfirmDialog
        open={showCancelConfirm}
        title={t("detail.cancelConfirm.title", {
          defaultValue: "Cancel batch?",
        })}
        message={
          underWay
            ? t("progress.cancelConfirm")
            : t("detail.cancelConfirm.description", {
                defaultValue:
                  "Cancelling marks this draft as cancelled. No stock will be moved.",
              })
        }
        confirmLabel={t("detail.cancelConfirm.confirm", {
          defaultValue: "Yes, cancel batch",
        })}
        cancelLabel={t("detail.cancelConfirm.keep", {
          defaultValue: "Keep batch",
        })}
        errorFallback={t("detail.cancelFailed", {
          defaultValue: "Failed to cancel production",
        })}
        onConfirm={handleCancel}
        onCancel={() => {
          setShowCancelConfirm(false);
          setCancelReason("");
        }}
        variant="danger"
      >
        <Textarea
          aria-label={t("detail.cancelReasonPlaceholder", {
            defaultValue: "Cancellation reason",
          })}
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          rows={2}
          className="w-full px-3 py-2 rounded-lg border border-border bg-surface-card text-sm text-on focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500"
          placeholder={t("detail.cancelReasonPlaceholder", {
            defaultValue: "Reason (optional)…",
          })}
          data-testid="maker-cancel-reason-input"
        />
      </ConfirmDialog>
    </div>
  );
}
