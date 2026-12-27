import { useState, useEffect, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { downloadBlob } from "@/utils/helpers";
import { toast } from "sonner";
import LoadingSpinner from "@/components/LoadingSpinner";
import { Badge } from "@/components/ui/Badge";
import { STATUS_COLORS } from "@/modules/purchase_orders/lib/statusColors";
import {
  InlineQueryError,
  QueryError,
  StaleRecordNotice,
} from "@/components/ui/QueryResult";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { isNotFoundError } from "@/lib/errors";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { useHasPermission } from "@/module-sdk";
import { useModules } from "@/contexts/ModulesContext";
import { runWithToast } from "@/lib/api/runWithToast";
import {
  usePurchaseOrder,
  useLinkedReceipts,
  useConfirmPurchaseOrder,
  useCancelPurchaseOrder,
  useClosePurchaseOrder,
  useSendPoEmail,
  useDownloadPoPdf,
  useApprovePO,
  useRejectPO,
  useRequestPOApproval,
  usePOApprovalRequests,
  usePOApprovalWorkflowConfigured,
} from "../hooks/usePurchaseOrders";
import { usePOConfirmRefusalToast } from "../hooks/usePOConfirmRefusalToast";
import type { TargetApprovalRequest as ApprovalRequest } from "@/lib/moduleRegistry";
import { usePartner } from "@/hooks/usePartners";
import PurchaseOrderFormModal from "../components/PurchaseOrderFormModal";
import { POLinesCard } from "../components/POLinesCard";
import { POActionBar } from "../components/POActionBar";
import { POApprovalStatusCard } from "../components/POApprovalStatusCard";
import { PODetailsCard } from "../components/PODetailsCard";
import { POLinkedReceiptsCard } from "../components/POLinkedReceiptsCard";
import { toAmount } from "@/utils/formatters";
import { totalAmounts, type LineAmounts } from "@/utils/money";
import type { PurchaseOrder } from "../types/purchase-orders";
import {
  POActionDialogs,
  type POActionType,
} from "../components/POActionDialogs";

/** Read the server's ``viewer_can_decide`` off the latest request. */
function resolveViewerCanDecide(
  approval: { viewer_can_decide?: boolean | null } | null,
): boolean | null | undefined {
  return approval?.viewer_can_decide;
}

/** The endpoint promises no date order, so pick the newest by `created_at`. */
function latestRequest(requests: ApprovalRequest[]): ApprovalRequest | null {
  if (requests.length === 0) return null;
  return (
    [...requests].sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    )[0] ?? null
  );
}

/**
 * The order's approval request, read once so header and card agree; a failed
 * read is reported, not "no request". While the card shows, it holds the
 * decision.
 */
function approvalStateOf(
  requests: { items?: ApprovalRequest[] } | undefined,
  po: PurchaseOrder | undefined,
  approvalsEnabled: boolean,
) {
  const latestApproval = latestRequest(
    (requests?.items ?? []).filter((r) => r.target_id === po?.id),
  );
  return {
    latestApproval,
    hasPendingApproval:
      latestApproval?.status === "PENDING" ||
      latestApproval?.status === "IN_PROGRESS",
    viewerCanDecide: resolveViewerCanDecide(latestApproval),
    approvalCardShown: po?.status === "PENDING_APPROVAL" && approvalsEnabled,
  };
}

/**
 * The order's stored totals: recomputing in floats can differ by a cent. The
 * fallback covers totals not sent; a `null` total is an unpriced line, which the
 * card says.
 */
function orderTotals(po: PurchaseOrder): LineAmounts {
  const computed = totalAmounts(
    po.lines.map((l) => ({
      quantity: l.quantity_ordered,
      unit_price: l.unit_price,
      tax_rate: l.tax_rate,
    })),
  );
  return {
    net: toAmount(po.total_net) ?? computed.net,
    tax: toAmount(po.total_tax) ?? computed.tax,
    gross: toAmount(po.total_gross) ?? computed.gross,
  };
}

/** When the newest posted receipt was posted; none while nothing has been. */
function lastPostedAt(
  receipts: { status: string; completed_at?: string | null }[],
): string | null {
  const posted = receipts
    .filter((receipt) => receipt.status === "COMPLETED")
    .map((receipt) => receipt.completed_at ?? "")
    .sort();
  return posted[posted.length - 1] || null;
}

export default function PurchaseOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation(["purchase_orders", "common"]);
  const { setHeader } = useModulePageHeader();

  const [showEdit, setShowEdit] = useState(false);
  const [actionType, setActionType] = useState<POActionType>(null);
  // Cancel needs purchase_orders:manage; checked by permission, not role name, so
  // custom roles work.
  const canManage = useCanManage("purchase_orders");
  const canWrite = useCanWrite("purchase_orders");
  // Approve/Reject check `approvals:approve`, not manage.
  const canDecide = useHasPermission("approvals:approve");
  const { isModuleEnabled } = useModules();

  const {
    data: po,
    isLoading,
    isError,
    error,
    refetch,
  } = usePurchaseOrder(id ?? "");
  // The header and approval slot read the same list, so they agree on what is
  // pending.
  const requestsQuery = usePOApprovalRequests();
  // The same bit the slot uses, from the server: the composing role has write but
  // no approvals read, so the workflow list answers it nothing.
  const workflowConfigured = usePOApprovalWorkflowConfigured();
  const confirmMutation = useConfirmPurchaseOrder();
  const offerWorkflowForm = usePOConfirmRefusalToast();
  const cancelMutation = useCancelPurchaseOrder();
  const closeMutation = useClosePurchaseOrder();
  const sendEmailMutation = useSendPoEmail();
  const downloadPdfMutation = useDownloadPoPdf();
  const approvePOMutation = useApprovePO();
  const rejectPOMutation = useRejectPO();
  const requestApprovalMutation = useRequestPOApproval();

  const {
    data: linkedReceipts = [],
    isLoading: receiptsLoading,
    isError: receiptsFailed,
    error: receiptsError,
    refetch: refetchReceipts,
  } = useLinkedReceipts(id ?? "");

  // The name comes from the order; the partner (for its e-mail) is fetched by id,
  // as a search page misses a deactivated supplier or one past its size.
  const partnerName = po?.partner_id
    ? (po.partner_name ?? po.partner_id)
    : null;
  const { data: partner } = usePartner(po?.partner_id ?? null);

  const approvalsEnabled = isModuleEnabled("approvals");
  const {
    latestApproval,
    hasPendingApproval,
    viewerCanDecide,
    approvalCardShown,
  } = approvalStateOf(requestsQuery.data, po, approvalsEnabled);

  const downloadPdf = downloadPdfMutation.mutateAsync;
  const handleDownloadPdf = useCallback(async () => {
    if (!po) return;
    const blob = await runWithToast(
      () => downloadPdf({ poId: po.id, lang: i18n.language }),
      { errorFallback: t("unknownError") },
    );
    if (blob) {
      downloadBlob(blob, `PO_${po.number.replace(/\//g, "-")}.pdf`);
    }
  }, [po, downloadPdf, i18n.language, t]);
  const openEdit = useCallback(() => setShowEdit(true), []);
  // Taken in on the receive screen, which returns here when asked.
  const openReceive = useCallback(() => {
    if (!po) return;
    navigate(`/warehouse/receive?order=${po.id}`, {
      state: { backTo: `/purchase-orders/${po.id}` },
    });
  }, [navigate, po]);
  const pdfPending = downloadPdfMutation.isPending;

  useEffect(() => {
    setHeader({
      backTo: "/purchase-orders",
      title: po ? po.number : t("title"),
      subtitle: partnerName ?? undefined,
      // Inline with the number, as on the document detail.
      statusBadge: po ? (
        <Badge variant={STATUS_COLORS[po.status] ?? "default"}>
          {t(`status.${po.status}`)}
        </Badge>
      ) : undefined,
      // On the line of the number, as on the document detail.
      actions: po ? (
        <POActionBar
          po={po}
          canManage={canManage}
          canDecide={canDecide}
          canWrite={canWrite}
          approvalsEnabled={approvalsEnabled}
          workflowConfigured={workflowConfigured}
          hasPendingApproval={hasPendingApproval}
          approvalCardShown={approvalCardShown}
          viewer_can_decide={viewerCanDecide}
          pdfPending={pdfPending}
          onEdit={openEdit}
          onAction={setActionType}
          onDownloadPdf={() => void handleDownloadPdf()}
          onReceive={openReceive}
        />
      ) : undefined,
    });
  }, [
    po,
    t,
    setHeader,
    partnerName,
    canManage,
    canDecide,
    canWrite,
    approvalsEnabled,
    workflowConfigured,
    hasPendingApproval,
    approvalCardShown,
    viewerCanDecide,
    pdfPending,
    openEdit,
    openReceive,
    handleDownloadPdf,
  ]);

  // A refusal stays inside its dialog; only success closes it.
  const done = (message: string) => {
    toast.success(message);
    setActionType(null);
  };

  const handleConfirm = async () => {
    if (!po) return;
    try {
      const updated = await confirmMutation.mutateAsync(po.id);
      done(
        updated.status === "PENDING_APPROVAL"
          ? t("sentForApproval")
          : t("confirmSuccess"),
      );
    } catch (err) {
      if (!offerWorkflowForm(err)) throw err;
      setActionType(null);
    }
  };

  const handleCancel = async () => {
    if (!po) return;
    await cancelMutation.mutateAsync(po.id);
    done(t("cancelSuccess"));
  };

  const handleClose = async () => {
    if (!po) return;
    await closeMutation.mutateAsync(po.id);
    done(t("closeSuccess"));
  };

  const handleSendEmail = async () => {
    if (!po) return;
    // The supplier reads it: send in the user's language, not the English default.
    await sendEmailMutation.mutateAsync({ poId: po.id, lang: i18n.language });
    done(t("emailSent"));
  };

  const handleApprove = async () => {
    if (!po) return;
    await approvePOMutation.mutateAsync({ poId: po.id });
    done(t("approveSuccess"));
  };

  const handleReject = async (reason: string) => {
    if (!po) return;
    await rejectPOMutation.mutateAsync({ poId: po.id, notes: reason });
    done(t("rejectSuccess"));
  };

  const handleRequestApproval = async () => {
    if (!po) return;
    await requestApprovalMutation.mutateAsync(po.id);
    done(t("requestApprovalSuccess"));
  };

  const handleDialogConfirm = () => {
    switch (actionType) {
      case "confirm":
        return handleConfirm();
      case "cancel":
        return handleCancel();
      case "close":
        return handleClose();
      case "approve":
        return handleApprove();
      case "requestApproval":
        return handleRequestApproval();
      case "send":
        return handleSendEmail();
      default:
        return undefined;
    }
  };

  if (isLoading) return <LoadingSpinner />;
  if (isError && !isNotFoundError(error) && !po) {
    // "Not found" differs from a failed load, which is worth retrying.
    return <QueryError error={error} onRetry={() => void refetch()} />;
  }
  if (!po) {
    return (
      <RecordNotFound
        title={t("notFound")}
        backTo="/purchase-orders"
        backLabel={t("backToList")}
      />
    );
  }

  const { net: poNet, tax: poTax, gross: poTotal } = orderTotals(po);

  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="purchase_orders" />
      <StaleRecordNotice
        error={error ?? (linkedReceipts.length > 0 ? receiptsError : null)}
        onRetry={() => {
          void refetch();
          void refetchReceipts();
        }}
      />
      {requestsQuery.isError && approvalsEnabled && (
        <InlineQueryError
          error={requestsQuery.error}
          onRetry={() => void requestsQuery.refetch()}
        />
      )}
      {approvalCardShown && (
        <POApprovalStatusCard
          po={po}
          onApprove={async (_requestId, notes) => {
            await approvePOMutation.mutateAsync({ poId: po.id, notes });
          }}
          onRequest={async () => {
            await requestApprovalMutation.mutateAsync(po.id);
          }}
          onReject={async (_requestId, notes) => {
            await rejectPOMutation.mutateAsync({ poId: po.id, notes });
          }}
        />
      )}

      {/* One column, so the details card spans the page. */}
      <div className="grid grid-cols-1 gap-4 md:gap-6">
        <PODetailsCard
          po={po}
          partnerName={partnerName}
          approval={latestApproval}
          completedAt={lastPostedAt(linkedReceipts)}
        />
      </div>

      <POLinesCard
        lines={po.lines}
        poNet={poNet}
        poTax={poTax}
        poTotal={poTotal}
        totalKnown={po.total_gross !== null}
        currency={po.currency}
        locale={i18n.language}
        status={po.status}
        t={t}
      />

      <POLinkedReceiptsCard
        poId={po.id}
        receiptCount={linkedReceipts.length}
        isLoading={receiptsLoading}
        // A list an earlier read brought stays; the notice above speaks for it.
        isError={receiptsFailed && linkedReceipts.length === 0}
        error={receiptsError}
        onRetry={() => void refetchReceipts()}
      />

      {showEdit && (
        <PurchaseOrderFormModal
          purchaseOrder={po}
          onClose={() => setShowEdit(false)}
          onSuccess={() => setShowEdit(false)}
        />
      )}

      <POActionDialogs
        po={po}
        actionType={actionType}
        partnerEmail={partner?.email ?? null}
        onConfirm={handleDialogConfirm}
        onCancel={() => setActionType(null)}
        onReject={handleReject}
      />
    </div>
  );
}
