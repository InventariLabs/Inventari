import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FileText, Plus } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState, EmptyStateAction } from "@/components/ui/EmptyState";
import {
  ListControlBar,
  type ListControlBarSearchProps,
} from "@/components/ui/ListControlBar";
import {
  PHONE_QUERY,
  PageActions,
  Pagination,
  type PagingProps,
  PhoneListTop,
  useMediaQuery,
} from "@/module-sdk";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryError } from "@/components/ui/QueryResult";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { PartnerFilterBanner } from "@/modules/partners/moduleApi";
import { extractApiError } from "@/lib/errors";
import PurchaseOrderFormModal from "@/modules/purchase_orders/components/PurchaseOrderFormModal";
import { PurchaseOrderList } from "@/modules/purchase_orders/components/PurchaseOrderList";
import {
  useCancelPurchaseOrder,
  useClosePurchaseOrder,
  useConfirmPurchaseOrder,
  usePurchaseOrder,
  usePurchaseOrders,
} from "@/modules/purchase_orders/hooks/usePurchaseOrders";
import { POConfirmDialog } from "@/modules/purchase_orders/components/POConfirmDialog";
import { usePOConfirmRefusalToast } from "@/modules/purchase_orders/hooks/usePOConfirmRefusalToast";
import type {
  POStatus,
  PurchaseOrder,
  PurchaseOrderRow,
} from "@/modules/purchase_orders/types/purchase-orders";
import { useFilteredList } from "@/module-sdk";

const PAGE_SIZE = 50;
const STATUS_FILTERS: Array<"ALL" | POStatus> = [
  "ALL",
  "DRAFT",
  "PENDING_APPROVAL",
  "CONFIRMED",
  "CLOSED",
  "COMPLETED",
  "CANCELLED",
];

/**
 * The order by id once loaded, else null. A failed read goes to `onFailed`, so
 * the press does not do nothing.
 */
function useOrderOnce(
  id: string | null,
  onFailed: (error: unknown) => void,
): PurchaseOrder | null {
  const { data, isError, error } = usePurchaseOrder(id ?? "");
  useEffect(() => {
    if (id !== null && isError) onFailed(error);
  }, [id, isError, error, onFailed]);
  return id !== null && data?.id === id ? data : null;
}

/** The list's search, filters and page, as the address holds them. */
function useOrderListAddress() {
  const list = useFilteredList(
    {
      status: { default: "ALL" },
      // Reached from a partner card as ?partner_id=….
      partner: { default: "", urlKey: "partner_id" },
    },
    { searchDebounceMs: 400, limit: PAGE_SIZE },
  );
  const statusFilter =
    STATUS_FILTERS.find((status) => status === list.values.status) ?? "ALL";
  return { list, statusFilter, partnerId: list.values.partner || null };
}

export default function PurchaseOrdersPage() {
  const { t } = useTranslation(["purchase_orders", "common"]);
  const navigate = useNavigate();
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("purchase_orders");
  const canManage = useCanManage("purchase_orders");
  const [showCreate, setShowCreate] = useState(false);
  // List rows carry no lines; editing and confirming need the whole order
  // (approval depends on every line having a price).
  const [editingId, setEditingId] = useState<string | null>(null);
  const editFailed = useCallback(
    (error: unknown) => {
      toast.error(extractApiError(error, t("unknownError")));
      setEditingId(null);
    },
    [t],
  );
  const editingPO = useOrderOnce(editingId, editFailed);
  const [actionId, setActionId] = useState<string | null>(null);
  const actionFailed = useCallback(
    (error: unknown) => {
      toast.error(extractApiError(error, t("unknownError")));
      setActionId(null);
      setActionType(null);
    },
    [t],
  );
  const actionPO = useOrderOnce(actionId, actionFailed);
  const [actionType, setActionType] = useState<
    "confirm" | "cancel" | "close" | null
  >(null);
  const { list, statusFilter, partnerId } = useOrderListAddress();

  useEffect(() => {
    setHeader({
      title: t("title"),
      actions: canWrite ? (
        <PageActions
          size="default"
          actions={[
            {
              id: "create",
              label: t("createOrder"),
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              onSelect: () => setShowCreate(true),
            },
          ]}
        />
      ) : undefined,
    });
  }, [t, setHeader, canWrite]);

  const { data, isLoading, isError, error, refetch } = usePurchaseOrders({
    search: list.search.trim() || undefined,
    status: statusFilter === "ALL" ? undefined : statusFilter,
    partner_id: partnerId ?? undefined,
    limit: list.limit,
    offset: list.skip,
  });
  const purchaseOrders = data?.items ?? [];
  const total = data?.total ?? 0;
  const paging = {
    skip: list.skip,
    limit: list.limit,
    total,
    onPrev: list.onPrev,
    onNext: list.onNext,
  };
  const confirmMutation = useConfirmPurchaseOrder();
  const cancelMutation = useCancelPurchaseOrder();
  const closeMutation = useClosePurchaseOrder();
  const offerWorkflowForm = usePOConfirmRefusalToast();

  const handleAction = (
    po: PurchaseOrderRow,
    type: "confirm" | "cancel" | "close",
  ) => {
    setActionId(po.id);
    setActionType(type);
  };

  const closeAction = () => {
    setActionId(null);
    setActionType(null);
  };

  // Answered to the dialog: a refusal stays inside it, saying why.
  const confirmAction = async () => {
    if (!actionPO || !actionType) return;
    if (actionType === "confirm") {
      try {
        const updated = await confirmMutation.mutateAsync(actionPO.id);
        toast.success(
          updated.status === "PENDING_APPROVAL"
            ? t("sentForApproval")
            : t("confirmSuccess"),
        );
      } catch (err) {
        if (!offerWorkflowForm(err)) throw err;
      }
    } else if (actionType === "close") {
      await closeMutation.mutateAsync(actionPO.id);
      toast.success(t("closeSuccess"));
    } else {
      await cancelMutation.mutateAsync(actionPO.id);
      toast.success(t("cancelSuccess"));
    }
    closeAction();
  };

  const hasFilters = Boolean(list.searchInput || statusFilter !== "ALL");

  return (
    <div className="space-y-2 md:space-y-6">
      <ReadOnlyNotice module="purchase_orders" />
      <OrderListTop
        search={{
          value: list.searchInput,
          onChange: list.setSearchInput,
          placeholder: t("searchPlaceholder"),
        }}
        active={statusFilter}
        onStatus={(status) => list.setFilter("status", status)}
        count={isError ? undefined : total}
        paging={paging}
      />

      <PartnerFilterBanner
        partnerId={partnerId}
        label={(name) => t("filters.partnerFilter", { name })}
        onClear={() => list.setFilter("partner", "")}
      />

      {isLoading && !data ? (
        <LoadingSpinner />
      ) : isError ? (
        /* A failed request is not "no orders yet", which invites a
        duplicate. */
        <QueryError error={error} onRetry={() => void refetch()} />
      ) : purchaseOrders.length === 0 ? (
        <PurchaseOrdersEmptyState
          hasFilters={hasFilters}
          canWrite={canWrite}
          onCreate={() => setShowCreate(true)}
        />
      ) : (
        <PurchaseOrderList
          purchaseOrders={purchaseOrders}
          canWrite={canWrite}
          canManage={canManage}
          onView={(po) => navigate(`/purchase-orders/${po.id}`)}
          onEdit={(po) => setEditingId(po.id)}
          onConfirm={(po) => handleAction(po, "confirm")}
          onCancel={(po) => handleAction(po, "cancel")}
          onClose={(po) => handleAction(po, "close")}
        />
      )}

      <Pagination {...paging} />

      {showCreate && (
        <PurchaseOrderFormModal
          onClose={() => setShowCreate(false)}
          onSuccess={() => setShowCreate(false)}
        />
      )}

      {editingPO && (
        <PurchaseOrderFormModal
          purchaseOrder={editingPO}
          onClose={() => setEditingId(null)}
          onSuccess={() => setEditingId(null)}
        />
      )}

      <POConfirmDialog
        po={actionPO}
        open={actionType === "confirm"}
        onConfirm={confirmAction}
        onCancel={closeAction}
      />

      <ConfirmDialog
        open={actionType === "cancel" && actionPO !== null}
        title={t("cancelOrder", { number: actionPO?.number })}
        message={t("cancelOrderDescription")}
        variant="danger"
        confirmLabel={t("cancelOrderAction")}
        errorFallback={t("cancelFailed")}
        cancelLabel={t("keepOrderAction")}
        onConfirm={confirmAction}
        onCancel={closeAction}
      />

      <ConfirmDialog
        open={actionType === "close" && actionPO !== null}
        title={t("closeOrder", { number: actionPO?.number })}
        message={t("closeOrderDescription")}
        variant="danger"
        confirmLabel={t("closeOrderAction")}
        errorFallback={t("closeFailed")}
        cancelLabel={t("keepOrderAction")}
        onConfirm={confirmAction}
        onCancel={closeAction}
      />
    </div>
  );
}

/** The list's search and its statuses: tabs, or chips to tap on a phone. */
function OrderListTop({
  search,
  active,
  onStatus,
  count,
  paging,
}: {
  search: ListControlBarSearchProps;
  active: "ALL" | POStatus;
  onStatus: (status: string) => void;
  /** Absent while the list cannot say how many orders there are. */
  count?: number;
  paging: PagingProps;
}) {
  const { t } = useTranslation(["purchase_orders", "common"]);
  const isPhone = useMediaQuery(PHONE_QUERY);
  const options = STATUS_FILTERS.map((status) => ({
    value: status,
    label: status === "ALL" ? t("statusAll") : t(`status.${status}`),
  }));
  if (!isPhone) {
    return (
      <ListControlBar
        search={search}
        primaryTabs={{ value: active, onChange: onStatus, options }}
        resultCount={count}
        paging={paging}
      />
    );
  }
  return (
    <PhoneListTop
      search={search}
      chips={options.map(({ value, label }) => ({
        key: value,
        label,
        active: value === active,
        onToggle: () => onStatus(value),
      }))}
      summary={count === undefined ? undefined : t("common:results", { count })}
    />
  );
}

/** Separate to keep the page under the `complexity` lint limit. */
function PurchaseOrdersEmptyState({
  hasFilters,
  canWrite,
  onCreate,
}: {
  hasFilters: boolean;
  canWrite: boolean;
  onCreate: () => void;
}) {
  const { t } = useTranslation(["purchase_orders", "common"]);
  return (
    <EmptyState
      icon={FileText}
      title={hasFilters ? t("emptyFilteredTitle") : t("noOrders")}
      description={
        hasFilters
          ? t("emptyFilteredDescription")
          : canWrite
            ? t("noOrdersDescription")
            : t("noOrdersDescriptionReadOnly")
      }
      primaryAction={
        !hasFilters && canWrite ? (
          <EmptyStateAction
            variant="outline"
            leftIcon={Plus}
            label={t("createOrder")}
            onClick={onCreate}
          />
        ) : undefined
      }
    />
  );
}
