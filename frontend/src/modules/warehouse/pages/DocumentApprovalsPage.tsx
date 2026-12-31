import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  Lock as LockIcon,
  Inbox,
  ExternalLink,
  User as UserIcon,
  Coins,
  ListOrdered,
  MapPin,
  ArrowRight,
  PackageCheck,
} from "lucide-react";
import { toast } from "sonner";

import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryError } from "@/components/ui/QueryResult";
import LoadingSpinner from "@/components/LoadingSpinner";
import { Pagination } from "@/module-sdk";
import { TypedSlot } from "@/components/Slot";
import { useHasPermission } from "@/hooks/useHasPermission";
import { DocumentStatusBadge } from "@/modules/warehouse/components/DocumentStatusBadge";
import { documentApprovalApi } from "@/modules/warehouse/api/documents";
import { useAwaitingApprovalDocuments } from "@/modules/warehouse/hooks/useAwaitingApprovalDocuments";
import { useDocumentLineNames } from "@/modules/warehouse/hooks/useDocumentLineNames";
import { useShowDocumentValue } from "@/modules/warehouse/hooks/useShowDocumentValue";
import {
  useApproveDocument,
  useDocumentApproval,
  useRejectDocument,
} from "@/modules/warehouse/hooks/useDocumentApproval";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useDocumentCurrency } from "@/hooks/useDocumentCurrency";
import { invalidation } from "@/lib/api/invalidation";
import { queryKeys } from "@/hooks/queries/keys";
import { useMoney } from "@/hooks/useMoney";
import type { WarehouseDocument } from "@/modules/warehouse/types";
import { formatRecentMoment } from "@/utils/formatters";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";

const PAGE_SIZE = 50;
const PREVIEW_LINES = 3;

export default function DocumentApprovalsPage() {
  const { t } = useTranslation("warehouse");
  const { setHeader } = useModulePageHeader();
  const enabledModules = useEnabledModulesOptional();
  const navigate = useNavigate();
  const canDecide = useHasPermission("approvals:approve");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkApproving, setBulkApproving] = useState(false);
  const queryClient = useQueryClient();
  const { data, isLoading, isError, error, refetch } =
    useAwaitingApprovalDocuments({
      offset,
      limit: PAGE_SIZE,
    });
  const [confirmBulk, setConfirmBulk] = useState(false);

  // Requests parked where nobody can decide them never reach this queue; unless
  // named here they read as an empty one.
  const parkedSection = (
    <TypedSlot
      name="approval_parked_requests"
      data={{
        targetType: "document",
        targetHref: (targetId) => `/warehouse/documents/${targetId}`,
      }}
    />
  );

  useEffect(() => {
    setHeader({
      title: t("approvalsQueue.title"),
      subtitle: t("approvalsQueue.subtitle"),
    });
  }, [t, setHeader]);

  const documents = data?.items ?? [];
  const total = data?.total ?? 0;

  const toggleSelected = (docId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) {
        next.delete(docId);
      } else {
        next.add(docId);
      }
      return next;
    });
  };

  const handleBulkApprove = async () => {
    if (selected.size === 0 || bulkApproving) return;
    setConfirmBulk(false);
    setBulkApproving(true);
    const ids = [...selected];
    const results = await Promise.allSettled(
      ids.map((docId) => documentApprovalApi.approve(docId)),
    );
    setBulkApproving(false);

    // Failures stay selected and are listed by number, so the approver knows
    // which are left.
    const failedIds = ids.filter((_, i) => results[i].status === "rejected");
    const numberOf = (docId: string) =>
      documents.find((doc) => doc.id === docId)?.number ?? docId;
    if (failedIds.length > 0) {
      toast.error(
        t("approvalsQueue.bulkApproveFailed", {
          count: failedIds.length,
          numbers: failedIds.map(numberOf).join(", "),
        }),
      );
    } else {
      toast.success(
        t("approvalsQueue.bulkApproveSuccess", { count: ids.length }),
      );
    }
    setSelected(new Set(failedIds));
    void queryClient.invalidateQueries({
      queryKey: queryKeys.documents.awaitingApproval,
    });
    // Each approval marks the "waiting for your decision" notice read.
    invalidation.notifications(queryClient);
  };

  if (isLoading) {
    return <LoadingSpinner />;
  }

  if (isError) {
    // A failed request must not show as "nothing waiting on you".
    return (
      <QueryError
        error={error}
        message={t("errors.loadApprovalsFailed")}
        onRetry={() => void refetch()}
      />
    );
  }

  // Without `approvals:approve` the server answers 200 with nothing for ever,
  // so don't promise that documents will appear here.
  if (documents.length === 0 && !canDecide) {
    return (
      <div className="space-y-3">
        {parkedSection}
        <EmptyState
          icon={LockIcon}
          title={t("approvalsQueue.emptyNoDecide")}
          description={t("approvalsQueue.emptyNoDecideHint")}
          // To the documents list the label names; /warehouse redirects to
          // History.
          secondaryAction={
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate("/warehouse/all")}
            >
              {t("approvalsQueue.emptyGoToDocuments")}
            </Button>
          }
        />
      </div>
    );
  }

  if (documents.length === 0) {
    return (
      <div className="space-y-3">
        {parkedSection}
        <EmptyState
          icon={Inbox}
          title={t("approvalsQueue.empty")}
          description={t("approvalsQueue.emptyHint")}
          primaryAction={
            // Names the Approvals module only where the workspace has it.
            enabledModules.includes("approvals") ? (
              <Link
                to="/approvals"
                className="text-sm font-medium text-on-primary hover:underline"
              >
                {t("approvalsQueue.emptyOtherModules")}
              </Link>
            ) : undefined
          }
          // The documents list is the way out even with approvals disabled.
          secondaryAction={
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate("/warehouse/all")}
            >
              {t("approvalsQueue.emptyGoToDocuments")}
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {parkedSection}
      {selected.size > 0 && (
        <div className="sticky top-[calc(var(--app-bar-height)+var(--app-notice-height,0px)+0.5rem)] md:top-[calc(var(--app-bar-height)+var(--module-nav-height)+var(--app-notice-height,0px)+0.5rem)] z-[var(--z-sticky)] flex items-center justify-between gap-3 rounded-lg border border-primary-200 bg-primary-50/95 px-3 py-2 backdrop-blur dark:border-primary-800 dark:bg-primary-950/80">
          <span className="text-sm font-medium text-primary-900 dark:text-primary-100">
            {t("approvalsQueue.selectedCount", { count: selected.size })}
          </span>
          <Button
            size="sm"
            variant="primary"
            leftIcon={<PackageCheck size={16} />}
            onClick={() => setConfirmBulk(true)}
            isLoading={bulkApproving}
          >
            {t("approvalsQueue.bulkApprove", { count: selected.size })}
          </Button>
        </div>
      )}

      {documents.map((doc) => (
        <ApprovalRequestCard
          key={doc.id}
          doc={doc}
          selected={selected.has(doc.id)}
          onToggleSelected={() => toggleSelected(doc.id)}
        />
      ))}

      <Pagination
        skip={offset}
        limit={PAGE_SIZE}
        total={total}
        onPrev={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
        onNext={() => setOffset(offset + PAGE_SIZE)}
      />

      {/* Bulk approval cannot be undone from here, so it asks first. */}
      <ConfirmDialog
        open={confirmBulk}
        title={t("approvalsQueue.bulkApproveConfirmTitle")}
        message={t("approvalsQueue.bulkApproveConfirmMessage", {
          count: selected.size,
        })}
        confirmLabel={t("approvalsQueue.bulkApprove", { count: selected.size })}
        onConfirm={() => void handleBulkApprove()}
        onCancel={() => setConfirmBulk(false)}
      />
    </div>
  );
}

interface ApprovalRequestCardProps {
  doc: WarehouseDocument;
  selected: boolean;
  onToggleSelected: () => void;
}

function ApprovalRequestCard({
  doc: storedDoc,
  selected,
  onToggleSelected,
}: ApprovalRequestCardProps) {
  const { t } = useTranslation("warehouse");
  // A line stored without a name takes it from its item, as on the detail page.
  const doc = useDocumentLineNames(storedDoc) ?? storedDoc;
  const { t: tApprovals } = useTranslation("approvals");
  const { data: approval } = useDocumentApproval(doc.id);
  const approveDocument = useApproveDocument();
  const rejectDocument = useRejectDocument();
  const currency = useDocumentCurrency(doc.currency ?? null);
  const money = useMoney();
  // Same two rules as the list row: value tracked and lines carry a price.
  const showValue = useShowDocumentValue(doc.type);

  // Same labels as the approvals dashboard.
  const docTypeLabel = tApprovals(`dashboard.docTypes.${doc.type}`, {
    defaultValue: doc.type,
  });

  const previewLines = useMemo(
    () => doc.lines.slice(0, PREVIEW_LINES),
    [doc.lines],
  );
  const hiddenLines = doc.lines.length - previewLines.length;

  const route = [doc.source_location_name, doc.target_location_name]
    .filter(Boolean)
    .join("");

  return (
    <Card>
      <CardContent className="p-5">
        {/* Two columns from xl (UI_GUIDELINES §3.2b); below, the facts
            (order-1) then the decision (order-2). */}
        <div className="grid grid-cols-1 gap-x-8 gap-y-4 xl:grid-cols-12">
          {/* The number is the one link to the document. */}
          <div className="xl:col-span-12">
            <div className="flex flex-wrap items-center gap-2">
              {/* The label is the 44 px target on a phone; the box stays 16
                  px. */}
              <label className="-m-3 flex h-touch w-touch shrink-0 cursor-pointer items-center justify-center sm:m-0 sm:h-auto sm:w-auto touch:-m-3">
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={onToggleSelected}
                  /* Without the number a screen reader hears twenty rows of
                     "Select". */
                  aria-label={t("approvalsQueue.selectDocument", {
                    number: doc.number,
                  })}
                  className="h-4 w-4 shrink-0 accent-primary-600"
                />
              </label>
              <span className="inline-flex items-center rounded-md bg-surface-inset px-2 py-0.5 text-xs font-medium text-on-secondary uppercase tracking-wide">
                {docTypeLabel}
              </span>
              {/* Looks like a link: a touch screen never shows a hover
                  state. */}
              <Link
                to={`/warehouse/documents/${doc.id}`}
                className="inline-flex items-center gap-1.5 text-sm md:text-lg font-semibold text-on tracking-tight underline-offset-4 hover:underline"
              >
                {doc.number}
                <ExternalLink size={14} className="text-on-muted" />
              </Link>
              {/* The approval request's state, as in the /approvals inbox. */}
              {approval ? (
                <TypedSlot
                  name="approval_request_badge"
                  data={{ status: approval.status }}
                  fallback={<DocumentStatusBadge status={doc.status} />}
                />
              ) : (
                <DocumentStatusBadge status={doc.status} />
              )}
            </div>
          </div>

          {/* On a phone the facts come before the button that signs off. */}
          <section className="flex flex-col gap-3 order-1 xl:order-1 xl:col-span-7">
            {/* Requester and how long it has waited, both the request's: the
                document's author and date are another record, so nothing stands
                in while it loads. */}
            {approval?.created_by_name && (
              <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-on">
                <UserIcon size={14} className="text-on-muted" />
                <span>{approval.created_by_name}</span>
                <span className="text-xs font-normal text-on-muted">
                  {t("approvalsQueue.requester")}
                </span>
                <span className="text-xs font-normal text-on-muted">
                  {/* A wrapped phone row would open with the dot. */}
                  <span aria-hidden="true" className="hidden sm:inline">
                    ·{" "}
                  </span>
                  {formatRecentMoment(approval.created_at)}
                </span>
              </p>
            )}

            {/* Meta-row: partner, route, value, lines */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-on-secondary">
              {doc.partner_snapshot?.name && (
                <span className="inline-flex items-center gap-1.5">
                  <UserIcon size={14} className="text-on-muted" />
                  {doc.partner_snapshot.name}
                </span>
              )}
              {route && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin size={14} className="text-on-muted" />
                  {/* Each end in its own element, as the ledger renders
                      places. */}
                  <span>{doc.source_location_name}</span>
                  {doc.source_location_name && doc.target_location_name && (
                    <ArrowRight size={12} className="text-on-muted" />
                  )}
                  <span>{doc.target_location_name}</span>
                </span>
              )}
              {/* Net, and saying so: the approval threshold is net. */}
              {showValue && doc.total_net != null && (
                <span className="inline-flex items-center gap-1.5 text-sm md:text-base font-semibold text-on">
                  <Coins size={14} className="text-on-muted" />
                  {t("targetSummary.netAmount", {
                    amount: money(doc.total_net, currency ?? null),
                  })}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <ListOrdered size={14} className="text-on-muted" />
                {t("targetSummary.linesCount", {
                  count: doc.lines.length,
                })}
              </span>
            </div>

            {/* First lines, so the approver sees what they sign off; the unit
                travels with the number. */}
            {previewLines.length > 0 && (
              <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-on-secondary">
                {previewLines.map((line) => (
                  <li key={line.id} className="flex items-center gap-1.5">
                    <span className="text-on">{line.name}</span>
                    <span className="shrink-0 whitespace-nowrap text-on-muted tabular-nums">
                      {" "}
                      ×{" "}
                      {formatQuantityLocalized(
                        t,
                        line.quantity,
                        line.uom?.symbol,
                      )}
                    </span>
                  </li>
                ))}
                {hiddenLines > 0 && (
                  <li className="text-on-muted">
                    {t("approvalsQueue.moreLines", { count: hiddenLines })}
                  </li>
                )}
              </ul>
            )}
          </section>

          {/* Progress and decision in the narrower column. */}
          {approval && (
            <section className="flex flex-col gap-4 order-2 xl:order-2 xl:col-span-5 xl:border-l xl:border-border xl:pl-8">
              {/* The adapters use the document endpoints: approve confirms the
                  document, reject returns it to DRAFT and notifies. The generic
                  /approvals/requests/{id}/reject would leave it stuck in
                  PENDING_APPROVAL. */}
              <TypedSlot
                name="approval_decision_panel"
                data={{
                  approval,
                  onApprove: async (req, notes) => {
                    await approveDocument.mutateAsync({
                      docId: req.target_id,
                      notes,
                    });
                  },
                  onReject: async (req, notes) => {
                    await rejectDocument.mutateAsync({
                      docId: req.target_id,
                      notes,
                    });
                  },
                }}
              />
            </section>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
