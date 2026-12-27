import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  User as UserIcon,
  Coins,
  ExternalLink,
  Barcode,
  SearchX,
  Workflow as WorkflowIcon,
} from "lucide-react";

import { Card, CardContent } from "@/components/ui/Card";
import { buttonVariants } from "@/components/ui/Button";
import { ListControlBar } from "@/components/ui/ListControlBar";
import Pagination from "@/components/ui/Pagination";
import { QueryError } from "@/components/ui/QueryResult";
import { DynamicIcon } from "@/components/ui/DynamicIcon";
import { queryKeys } from "@/hooks/queries/keys";
import { invalidation } from "@/lib/api/invalidation";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useHasPermission } from "@/hooks/useHasPermission";
import { useDocumentCurrency } from "@/hooks/useDocumentCurrency";
import { useApprovalRequests } from "@/modules/approvals/hooks/useApprovalRequests";
import {
  useCanConfigureWorkflows,
  useCanDecideApprovals,
  useCanReadWorkflows,
} from "@/modules/approvals/hooks/useApprovalPermissions";
import { useApprovalWorkflows } from "@/modules/approvals/hooks/useApprovalWorkflows";
import { ApprovalBadge } from "@/modules/approvals/components/ApprovalBadge";
import { ApprovalStageStepper } from "@/modules/approvals/components/ApprovalStageStepper";
import { ApprovalDecisionPanel } from "@/modules/approvals/components/ApprovalDecisionPanel";
import { SummaryLines } from "@/modules/approvals/components/SummaryLines";
import {
  targetDecisionApi,
  type ApprovalRequest,
} from "@/modules/approvals/api/approvals";
import { OPEN_APPROVAL_STATES } from "@/modules/approvals/approvalStates";
import { targetPath } from "@/modules/approvals/targetTypes";
import { formatMoney, formatDate } from "@/utils/formatters";
import { cn } from "@/lib/utils";
import { EmptyState, useQueuedSearchParams } from "@/module-sdk";

// A decision queue opens on open states; cancelled ones (e.g. a deleted
// document) belong under an explicit tab.
const OPEN_STATES = OPEN_APPROVAL_STATES;

const STATUS_TABS: { value: string; key: string }[] = [
  { value: OPEN_STATES, key: "dashboard.tabs.waiting" },
  { value: "APPROVED", key: "dashboard.tabs.approved" },
  { value: "REJECTED", key: "dashboard.tabs.rejected" },
  { value: "CANCELLED", key: "dashboard.tabs.cancelled" },
  { value: "", key: "dashboard.tabs.all" },
];

// Keys, so labels follow the locale.
const TARGET_TYPE_KEYS: Record<string, string> = {
  document: "dashboard.targetTypes.document",
  equipment_checkout: "dashboard.targetTypes.equipmentCheckout",
  purchase_order: "dashboard.targetTypes.purchaseOrder",
};

// A target type missing from `targetPath` gets no link.
const TARGET_LINK_LABELS: Record<string, string> = {
  document: "dashboard.viewDocument",
  purchase_order: "dashboard.viewPurchaseOrder",
  equipment_checkout: "dashboard.viewEquipment",
};

/** "No requests are waiting" is true only of the waiting tab. */
function emptyTitle(
  t: TFunction<"approvals">,
  statusFilter: string,
  canDecide: boolean,
): string {
  switch (statusFilter) {
    case "APPROVED":
      return t("dashboard.emptyApproved");
    case "REJECTED":
      return t("dashboard.emptyRejected");
    case "CANCELLED":
      return t("dashboard.emptyCancelled");
    case "":
      return t("dashboard.emptyAll");
    default:
      return canDecide ? t("dashboard.empty") : t("dashboard.emptyNoDecide");
  }
}

// ~300px per RequestCard; 100 cards made the page ~31k px tall.
const PAGE_SIZE = 20;

export default function ApprovalsDashboard() {
  const { t } = useTranslation("approvals");
  const { setHeader } = useModulePageHeader();
  // Read from the address on every render (links change it without remounting); an
  // unknown value must not select nothing.
  const [searchParams, writeParams] = useQueuedSearchParams();
  const requestedStatus = searchParams.get("status");
  const statusFilter = STATUS_TABS.some((tab) => tab.value === requestedStatus)
    ? (requestedStatus as string)
    : OPEN_STATES;
  const selectStatus = (value: string) =>
    writeParams((next) => {
      if (value === OPEN_STATES) next.delete("status");
      else next.set("status", value);
    });
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    setHeader({
      title: t("approvals:dashboard.title"),
      subtitle: t("approvals:dashboard.subtitle"),
    });
  }, [t, setHeader]);

  // Reset pagination whenever the status tab or the search text changes.
  useEffect(() => {
    setOffset(0);
  }, [statusFilter, search]);

  const canDecide = useCanDecideApprovals();
  // The settings link is administrator-only, like its screen.
  const isAdmin = useHasPermission("admin:access");
  const { data, isLoading, isError, error, refetch } = useApprovalRequests({
    status: statusFilter || undefined,
    search: search.trim() || undefined,
    offset,
    limit: PAGE_SIZE,
  });

  const requests = data?.items ?? [];
  const total = data?.total ?? 0;

  return (
    <div className="space-y-4 md:space-y-6">
      {/* The way to the self-approval setting, which some workflows need in
      order to be saved. */}
      {isAdmin && (
        <div className="flex justify-end">
          <Link
            to="/settings/modules/approvals"
            className="inline-flex min-h-6 items-center gap-1 text-sm text-on-secondary underline hover:text-on md:min-h-0"
          >
            <ExternalLink size={14} />
            {t("common:settings.moduleSettings.open")}
          </Link>
        </div>
      )}
      <ListControlBar
        search={{
          value: search,
          onChange: setSearch,
          placeholder: t("dashboard.searchPlaceholder"),
          maxLength: 100,
        }}
        primaryTabs={{
          value: statusFilter,
          onChange: (value) => selectStatus(value as string),
          options: STATUS_TABS.map((tab) => ({
            value: tab.value,
            label: t(tab.key),
          })),
        }}
      />

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <p className="text-on-muted">{t("common:messages.loading")}</p>
        </div>
      ) : isError ? (
        /* A failed load must not read as "nothing to approve". */
        <QueryError error={error} onRetry={() => void refetch()} />
      ) : requests.length === 0 ? (
        <QueueEmptyState
          canDecide={canDecide}
          search={search.trim()}
          statusFilter={statusFilter}
        />
      ) : (
        <div className="space-y-3">
          {requests.map((request) => (
            <RequestCard key={request.id} request={request} />
          ))}
        </div>
      )}

      <Pagination
        skip={offset}
        limit={PAGE_SIZE}
        total={total}
        onPrev={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
        onNext={() => setOffset(offset + PAGE_SIZE)}
      />
    </div>
  );
}

/** Nothing can be sent for approval until a workflow is switched on. */
function NoWorkflowState({
  hasSavedWorkflows,
}: {
  hasSavedWorkflows: boolean;
}) {
  const { t } = useTranslation("approvals");
  const canConfigure = useCanConfigureWorkflows();
  return (
    <EmptyState
      icon={WorkflowIcon}
      title={t("dashboard.noWorkflow")}
      description={t(
        canConfigure
          ? "dashboard.noWorkflowHint"
          : "dashboard.noWorkflowHintReadOnly",
      )}
      primaryAction={
        canConfigure && (
          <Link
            to={
              hasSavedWorkflows
                ? "/approvals/workflows"
                : "/approvals/workflows?new=1"
            }
            className={buttonVariants({ variant: "primary" })}
          >
            {t("dashboard.openWorkflows")}
          </Link>
        )
      }
    />
  );
}

/** A search with no match says so, not "no requests are waiting". */
function QueueEmptyState({
  canDecide,
  search,
  statusFilter,
}: {
  canDecide: boolean;
  search: string;
  statusFilter: string;
}) {
  const { t } = useTranslation("approvals");
  const canRead = useCanReadWorkflows();
  const { data: workflows, isLoading, isError } = useApprovalWorkflows();
  // Claimed only by an account that can see the list; others get an empty one.
  const nothingCanArrive =
    canRead &&
    !isError &&
    workflows?.some((wf) => wf.is_active && wf.stages.length > 0) === false;
  if (search) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <SearchX size={48} className="text-on-muted/40 mb-4" />
        <h3 className="text-sm md:text-lg font-medium text-on">
          {t("dashboard.noMatch", { search })}
        </h3>
        <p className="mt-1 max-w-md text-sm text-on-muted">
          {t("dashboard.noMatchHint")}
        </p>
      </div>
    );
  }
  // Which of the two empty states this is waits for the workflows.
  if (canRead && isLoading) {
    return (
      <p className="py-12 text-center text-on-muted">
        {t("common:messages.loading")}
      </p>
    );
  }
  // Without a covering workflow the server refuses requests, so name the missing
  // step.
  if (nothingCanArrive && (statusFilter === OPEN_STATES || !statusFilter)) {
    return <NoWorkflowState hasSavedWorkflows={Boolean(workflows?.length)} />;
  }
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <DynamicIcon
        name={canDecide ? "CheckCheck" : "Lock"}
        size={48}
        className="text-on-muted/40 mb-4"
      />
      {/* Without `approvals:approve` the server list holds only the reader's
      own requests. */}
      <h3 className="text-sm md:text-lg font-medium text-on">
        {emptyTitle(t, statusFilter, canDecide)}
      </h3>
      {statusFilter === OPEN_STATES && (
        <p className="mt-1 max-w-md text-sm text-on-muted">
          {canDecide
            ? t("dashboard.emptyHint")
            : t("dashboard.emptyNoDecideHint")}
        </p>
      )}
    </div>
  );
}

/**
 * Who gets the equipment and until when (`meta_data.checkout`); a request
 * without it covers the next checkout, and says so.
 */
function CheckoutAskLine({ request }: { request: ApprovalRequest }) {
  const { t } = useTranslation("approvals");
  if (request.target_type !== "equipment_checkout") return null;
  const asked = (request.meta_data as { checkout?: CheckoutAsk } | null)
    ?.checkout;
  if (!asked?.holder) {
    return (
      <p className="text-sm text-on-muted">{t("dashboard.checkoutAnyone")}</p>
    );
  }
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-sm text-on">
      <UserIcon size={14} className="text-on-muted" />
      <span>{t("dashboard.checkoutFor", { holder: asked.holder })}</span>
      {asked.expected_return_at && (
        <span className="text-on-secondary">
          {t("dashboard.checkoutUntil", {
            date: formatDate(asked.expected_return_at),
          })}
        </span>
      )}
    </p>
  );
}

type CheckoutAsk = { holder?: string; expected_return_at?: string | null };

function TargetTypeBadge({ targetType }: { targetType: string }) {
  const { t } = useTranslation("approvals");
  const labelKey = TARGET_TYPE_KEYS[targetType];
  const label = labelKey ? t(labelKey) : targetType;
  return (
    <span className="inline-flex items-center rounded-md bg-surface-inset px-2 py-0.5 text-xs font-medium text-on-secondary uppercase tracking-wide">
      {label}
    </span>
  );
}

function RequestCard({ request }: { request: ApprovalRequest }) {
  const { t } = useTranslation("approvals");
  const queryClient = useQueryClient();
  // The target's own decide route if it has one, else the stage endpoint.
  const adapter = targetDecisionApi[request.target_type];
  const summary = request.target_summary;
  const currency = useDocumentCurrency(summary?.currency ?? null);
  const isDoc = request.target_type === "document";
  const targetHref = targetPath(request.target_type, request.target_id);
  const isCancelled = request.status === "CANCELLED";

  // The adapter moves the target too; the generic fallback is inside
  // ApprovalDecisionButtons.
  const handleApprove = async (approval: ApprovalRequest, notes?: string) => {
    if (adapter) {
      await adapter.approve(approval.target_id, notes);
    }
    await queryClient.invalidateQueries({
      queryKey: queryKeys.approvals.requests,
    });
    // Adapters bypass the mutation hooks, so refresh the notices here.
    invalidation.notifications(queryClient);
  };

  const handleReject = async (approval: ApprovalRequest, notes: string) => {
    if (adapter) {
      await adapter.reject(approval.target_id, notes);
    }
    await queryClient.invalidateQueries({
      queryKey: queryKeys.approvals.requests,
    });
    // Adapters bypass the mutation hooks, so refresh the notices here.
    invalidation.notifications(queryClient);
  };

  const requester = request.created_by_name;
  const createdAt = formatDate(request.created_at);

  const docTypeLabel = summary?.type
    ? t(`dashboard.docTypes.${summary.type}`, { defaultValue: summary.type })
    : null;

  // Without a partner (internal transfers), show source→target location.
  const showLocationRoute =
    !!summary &&
    !summary.partner_name &&
    (summary.source_location_name || summary.target_location_name);

  return (
    <Card data-testid="approval-card">
      <CardContent className="p-5">
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {/* The document type leads, as in the other queue; non-documents get the
              target badge. */}
              {docTypeLabel ? (
                <span className="inline-flex items-center rounded-md bg-surface-inset px-2 py-0.5 text-xs font-medium text-on-secondary uppercase tracking-wide">
                  {docTypeLabel}
                </span>
              ) : (
                <TargetTypeBadge targetType={request.target_type} />
              )}
              <span className="text-sm md:text-lg font-semibold text-on tracking-tight">
                {summary?.number ??
                  (isDoc ? (
                    // A document with no summary was deleted (which cancels its request).
                    <span className="text-on-muted">
                      {t("dashboard.targetDeleted")}
                    </span>
                  ) : (
                    <span className="font-mono text-on-muted">
                      {request.target_id.slice(0, 8)}…
                    </span>
                  ))}
              </span>
              <ApprovalBadge
                status={request.status}
                stage={{
                  current: request.current_stage,
                  total: request.total_stages,
                }}
              />
            </div>
            {/* No link to a deleted target: it would 404. */}
            {targetHref && summary && (
              <Link
                to={targetHref}
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "gap-1.5 self-start sm:self-auto",
                )}
              >
                <ExternalLink size={14} />
                {t(TARGET_LINK_LABELS[request.target_type])}
              </Link>
            )}
          </div>

          {/* The requester is the approver's most important signal. */}
          {requester && (
            <p className="flex items-center gap-1.5 text-sm font-medium text-on">
              <UserIcon size={14} className="text-on-muted" />
              <span>{t("dashboard.requestedBy", { name: requester })}</span>
              <span className="whitespace-nowrap text-xs font-normal text-on-muted">
                {/* Hidden on a phone, where wrapping would strand the dot. */}
                <span aria-hidden="true" className="hidden sm:inline">
                  ·{" "}
                </span>
                {createdAt}
              </span>
            </p>
          )}

          <CheckoutAskLine request={request} />

          {summary && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-on-secondary">
              {summary.partner_name && (
                <span className="inline-flex items-center gap-1.5">
                  <UserIcon size={14} className="text-on-muted" />
                  {summary.partner_name}
                </span>
              )}
              {summary.serial_number && (
                <span className="inline-flex items-center gap-1.5">
                  <Barcode size={14} className="text-on-muted" />
                  {t("dashboard.targetSummary.serialNumber", {
                    serial: summary.serial_number,
                  })}
                </span>
              )}
              {summary.total_value != null && (
                <span className="inline-flex items-center gap-1.5 text-sm md:text-base font-semibold text-on">
                  <Coins size={14} className="text-on-muted" />
                  {t("dashboard.targetSummary.netAmount", {
                    amount: formatMoney(summary.total_value, currency ?? null),
                  })}
                </span>
              )}
              {summary.lines_count > 0 && <SummaryLines summary={summary} />}
              {showLocationRoute && (
                <span className="inline-flex items-center gap-1.5 text-on-muted">
                  {t("dashboard.locationRoute", {
                    from: summary.source_location_name ?? "—",
                    to: summary.target_location_name ?? "—",
                  })}
                </span>
              )}
            </div>
          )}

          {/* On mobile the decision comes above the stepper, reachable without
          scrolling. */}
          <div className="flex flex-col gap-4">
            <div className="order-2 md:order-1">
              {/* A withdrawn request reaches no stage; a stage under it would read as
              queued. */}
              {isCancelled ? (
                request.cancelled_at && (
                  <p className="text-xs text-on-muted">
                    {t("dashboard.cancelledOn", {
                      date: formatDate(request.cancelled_at),
                    })}
                  </p>
                )
              ) : (
                <>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="text-[10px] font-medium uppercase tracking-widest text-on-muted">
                      {t("dashboard.section.approvalProgress")}
                    </p>
                    {request.total_stages > 1 && (
                      <span className="text-xs text-on-muted">
                        {t("dashboard.stepper.stageOfTotal", {
                          current: request.current_stage,
                          total: request.total_stages,
                        })}
                      </span>
                    )}
                  </div>
                  <ApprovalStageStepper
                    stages={request.workflow_stages}
                    currentStage={request.current_stage}
                    totalStages={request.total_stages}
                    status={request.status}
                    decisions={request.decisions}
                  />
                </>
              )}
            </div>
            <ApprovalDecisionPanel
              className="order-1 md:order-2"
              approval={request}
              onApprove={adapter ? handleApprove : undefined}
              onReject={adapter ? handleReject : undefined}
            />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
