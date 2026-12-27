import { useEffect, useRef, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { Hammer, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import {
  PHONE_QUERY,
  TypedSlot,
  StaleRecordNotice,
  useMediaQuery,
  useRecordOnPhone,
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
import { ProductionRunActions } from "@/modules/maker/components/ProductionRunActions";
import { PhoneRunActions } from "@/modules/maker/components/PhoneRunActions";
import { createRunHandles } from "@/modules/maker/lib/runActionHandle";
import { ProductionStatusBadge } from "@/modules/maker/components/ProductionStatusBadge";
import { RunNotesCard } from "@/modules/maker/components/RunNotesCard";
import { RunPortions } from "@/modules/maker/components/RunPortions";
import { RunSteps } from "@/modules/maker/components/RunSteps";
import { OrderEditForm } from "@/modules/maker/components/OrderEditForm";
import { ProductionIngredientsTable } from "@/modules/maker/components/ProductionIngredientsTable";
import { RunCoverageCard } from "@/modules/maker/components/RunCoverageCard";
import { OrderStockMoves } from "@/modules/maker/components/OrderStockMoves";
import { PhoneRunBody } from "@/modules/maker/components/PhoneRunBody";
import { ProductionOrderStats } from "@/modules/maker/components/ProductionOrderStats";
import { OrderMissingButton } from "@/modules/maker/components/OrderMissingButton";
import { ShortageModal } from "@/modules/maker/components/ShortageModal";
import { CompleteRunDialog } from "@/modules/maker/components/CompleteRunDialog";
import { OutputBatchCard } from "@/modules/maker/components/OutputBatchCard";
import { RunAttachmentsSection } from "@/modules/maker/components/RunAttachmentsSection";
import { formatDecimalQty } from "@/utils/formatters";
import { formatDate } from "@/utils/helpers";
import { Disclosure } from "@/modules/shared/components/Disclosure";
import {
  useCancelProduction,
  useProductionOrder,
} from "@/modules/maker/hooks/useProduction";
import { useDuplicateOrderNavigation } from "@/modules/maker/hooks/useDuplicateOrderNavigation";
import { useCompleteRun } from "@/modules/maker/hooks/useCompleteRun";
import { usePlannedConsumption } from "@/modules/maker/hooks/usePlannedConsumption";
import type { ProductionOrder } from "@/modules/maker/types/maker";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";

/**
 * What a run under way keeps behind its steps and ingredients: putting a part
 * that is ready on the shelf, and the records. The part opens by itself once
 * one has been put aside.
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

function CancelReason({ reason }: { reason: string | null | undefined }) {
  const { t } = useTranslation("maker");
  if (!reason) return null;
  return (
    <Card className="p-4 border-red-100 bg-red-50/50">
      <div className="text-xs uppercase tracking-widest text-on-muted font-medium mb-1">
        {t("detail.cancelReason", { defaultValue: "Cancel reason" })}
      </div>
      <p className="text-sm text-on whitespace-pre-wrap">{reason}</p>
    </Card>
  );
}

/** The row above a run's cards. A phone's header has the status and the
 *  actions, which leaves the row only a run without a number to name; it stays
 *  in place for the dialogs it holds. */
function RunToolbar(props: ComponentProps<typeof ProductionRunActions>) {
  const { order, headless } = props;
  const gone = headless && Boolean(order.number);
  return (
    <div
      className={
        gone
          ? "contents [&:first-child+*]:!mt-0"
          : "flex flex-wrap items-start justify-between gap-4"
      }
    >
      {/* The page title names the product and the batch number. A run
          without a number is told apart by its id, shortened — the full
          value stays in the tooltip for anyone tracing a record. */}
      {order.number ? null : (
        <div
          className="flex items-center gap-2 text-on-muted text-xs font-mono"
          title={order.id}
        >
          <Hammer size={14} />
          {order.id.slice(0, 8)}
        </div>
      )}
      <ProductionRunActions {...props} />
    </div>
  );
}

export default function ProductionDetailPage() {
  const { t } = useTranslation("maker");
  const { orderId } = useParams<{ orderId: string }>();
  const navigate = useNavigate();
  const { setHeader } = useModulePageHeader();
  // Taking a run back is the manager's call — the same split the documents
  // module draws between executing a document and cancelling it. Edit,
  // Complete and Duplicate belong to the floor and stay with maker:write.
  const canManage = useCanManage("maker");
  const canWrite = useCanWrite("maker");

  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [isEditing, setIsEditing] = useState(false);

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
  const { duplicate, isDuplicating } = useDuplicateOrderNavigation();
  const completeRun = useCompleteRun(order);
  // Shared by the phone's header and the row that holds the dialogs.
  const [runHandles] = useState(createRunHandles);
  const {
    setShowConfirm: setShowCompleteConfirm,
    shortages: completeShortages,
    setShortages: setCompleteShortages,
    shortAtCreate,
    refusedAt,
    showShortage,
  } = completeRun;

  // Opening the closing dialog reads the form's current defaults, so the
  // header calls through to the latest one.
  const openComplete = useRef(() => {});
  useEffect(() => {
    openComplete.current = () => setShowCompleteConfirm(true);
  });

  // A phone has the run's status and actions in the header's one row.
  const isPhone = useMediaQuery(PHONE_QUERY);
  // The body holds its shape while a dialog of it is open.
  const rowsOnPhone = useRecordOnPhone();
  useEffect(() => {
    const qty =
      order &&
      formatQuantityLocalized(t, order.planned_qty, order.output_uom_symbol);
    const planned = order && { qty };
    const name = order?.output_template_name ?? t("detail.title");
    const plannedSummary = order?.from_ingredients
      ? t("fromIngredients.estimateSummary", planned)
      : t("detail.plannedSummary", planned);
    let summary = plannedSummary;
    if (order?.status === "IN_PROGRESS" && order.started_on) {
      summary = t("progress.summary", {
        qty,
        day: formatDate(order.started_on),
      });
    }
    // Name the run by what is being produced, not by a quantity: three screens
    // of the module would otherwise all be titled by their amount.
    let title = order?.number
      ? t("detail.titleNumbered", { name, number: order.number })
      : name;
    let subtitle = order ? summary : t("detail.subtitle");
    // A phone's one line holds the number; the product stands under it, and the
    // day the run started is one of the figures below.
    if (isPhone && order?.number) {
      title = order.number;
      subtitle = `${name} · ${plannedSummary}`;
    }
    setHeader({
      title,
      subtitle,
      // How many pieces the batch is for is said nowhere else on the page.
      subtitleOnPhone: !!order,
      backTo: "/maker/production",
      statusBadge:
        isPhone && order ? (
          <ProductionStatusBadge status={order.status} />
        ) : undefined,
      actions:
        isPhone && order ? (
          <PhoneRunActions
            order={order}
            canManage={canManage}
            canWrite={canWrite}
            onEdit={() => setIsEditing((v) => !v)}
            onCancel={() => setShowCancelConfirm(true)}
            onComplete={() => openComplete.current()}
            handles={runHandles}
          />
        ) : undefined,
    });
  }, [order, t, setHeader, isPhone, canManage, canWrite, runHandles]);

  // An order that was cancelled away and a request that failed are two
  // different answers: "failed to load" over a deleted order sends the reader
  // looking for a fault that is not there.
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

  const isDraft = order.status === "DRAFT";
  const underWay = order.status === "IN_PROGRESS";
  const completedLines = order.lines ?? [];

  const materials = (
    <ProductionIngredientsTable
      lines={completedLines}
      planned={plannedEntries}
      isPlanned={isPlanned}
      stated={!!order.from_ingredients}
      returned={order.status === "CANCELLED" && completedLines.length > 0}
      shortages={shortages}
      shortageCount={order.shortage_count}
      totalCost={order.total_cost}
    />
  );
  const cancelled = <CancelReason reason={order.cancel_reason} />;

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
      <RunToolbar
        headless={isPhone}
        handles={runHandles}
        order={order}
        canManage={canManage}
        canWrite={canWrite}
        isDuplicating={isDuplicating}
        onEdit={() => setIsEditing((v) => !v)}
        onCancel={() => setShowCancelConfirm(true)}
        onComplete={() => setShowCompleteConfirm(true)}
        onDuplicate={() => duplicate(order.id)}
        onShortage={showShortage}
      />

      {rowsOnPhone && !(isEditing && isDraft) ? (
        <PhoneRunBody
          order={order}
          canWrite={canWrite}
          materials={materials}
          cancelReason={cancelled}
        />
      ) : (
        <>
          {isEditing && isDraft ? (
            <OrderEditForm
              orderId={order.id}
              initial={{
                // The rest of the module shows quantities trimmed; the edit form
                // was the one place that opened on a raw "1.0000".
                planned_qty: order.from_ingredients
                  ? null
                  : formatDecimalQty(order.planned_qty),
                production_date: order.production_date,
                notes: order.notes,
              }}
              onDone={() => setIsEditing(false)}
            />
          ) : (
            <>
              <ProductionOrderStats order={order} />
              <OutputBatchCard order={order} />
              {!underWay && <RunNotesCard order={order} canWrite={canWrite} />}
            </>
          )}

          {underWay && <RunSteps order={order} canWrite={canWrite} />}

          <RunCoverageCard order={order} />

          {materials}

          {cancelled}

          {order.produced_item_id && (
            <Card className="p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs uppercase tracking-widest text-on-muted font-medium">
                  {t("detail.producedItem", { defaultValue: "Produced item" })}
                </div>
                <p
                  className="text-sm text-on-secondary mt-1 break-words"
                  title={order.produced_item_id}
                >
                  {order.produced_item_name ??
                    order.output_template_name ??
                    "—"}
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
                {t("detail.viewProducedItem", { defaultValue: "View item" })}
              </Button>
            </Card>
          )}

          {underWay ? (
            <UnderWay order={order} canWrite={canWrite} />
          ) : (
            <>
              <OrderStockMoves orderId={orderId} />
              <RunAttachmentsSection orderId={order.id} />
            </>
          )}
        </>
      )}

      {/* A trade add-on's log of the batch, after what production shows. */}
      <TypedSlot name="maker_batch_extra" data={{ order }} />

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
        title={
          refusedAt === "start"
            ? t("availability.startShortage")
            : t("availability.completeShortage")
        }
        // Two different facts share one refusal: the run was born over stock
        // (the order recorded it), or the stock moved since. Saying the same
        // sentence for both sent readers looking for a theft of wax that
        // never happened. A refused finish also says why it is refused, when
        // a batch recorded as already made is taken over the same shortage.
        hint={[
          shortAtCreate
            ? t("availability.completeShortageHintNever")
            : t("availability.completeShortageHint"),
          refusedAt === "complete" && t("availability.completeNeedsStock"),
        ]
          .filter(Boolean)
          .join(" ")}
        onCancel={() => setCompleteShortages(null)}
        action={<OrderMissingButton scope={{ order_id: order.id }} />}
      />

      <ConfirmDialog
        open={showCancelConfirm}
        title={t("detail.cancelConfirm.title", {
          defaultValue: "Cancel batch?",
        })}
        message={
          order.status === "IN_PROGRESS"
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
