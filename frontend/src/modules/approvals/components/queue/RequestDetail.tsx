import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Barcode, ExternalLink, User as UserIcon } from "lucide-react";

import { buttonVariants } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { queryKeys } from "@/hooks/queries/keys";
import { useDocumentCurrency } from "@/hooks/useDocumentCurrency";
import { invalidation } from "@/lib/api/invalidation";
import { cn } from "@/lib/utils";
import { formatDate, formatMoney } from "@/utils/formatters";
import {
  targetDecisionApi,
  type ApprovalRequest,
} from "@/modules/approvals/api/approvals";
import { ApprovalBadge } from "@/modules/approvals/components/ApprovalBadge";
import { ApprovalDeadEndNotice } from "@/modules/approvals/components/ApprovalDeadEndNotice";
import { useCanDecideOnApproval } from "@/modules/approvals/hooks/useApprovalPermissions";
import { targetPath } from "@/modules/approvals/targetTypes";
import { ApprovalRoute } from "./ApprovalRoute";
import { DecisionBar } from "./DecisionBar";
import { RequestLines } from "./RequestLines";
import {
  isOpenRequest,
  kindLabel,
  locationRoute,
  requestNumber,
} from "./queueModel";

// A target type missing from `targetPath` gets no link.
const TARGET_LINK_LABELS: Record<string, string> = {
  document: "dashboard.viewDocument",
  purchase_order: "dashboard.viewPurchaseOrder",
  equipment_checkout: "dashboard.viewEquipment",
};

interface RequestDetailProps {
  request: ApprovalRequest;
  /** The detail is the whole screen, not a panel beside the list. */
  alone?: boolean;
  /** Why the lines could not be read, when they could not. */
  readError: Error | null;
  onRetry: () => void;
  onDecided: () => void;
}

/**
 * What is open, what it is with and what it is worth. Alone on a phone the
 * page's title already carries the number, and the amount leads.
 */
function RequestHeader({
  request,
  currency,
  alone,
  children,
}: {
  request: ApprovalRequest;
  currency: string | null;
  alone?: boolean;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation("approvals");
  const summary = request.target_summary;
  const closed = !isOpenRequest(request) && (
    <ApprovalBadge status={request.status} />
  );
  const amount = summary?.total_value != null && (
    <p className={cn(!alone && "text-right")}>
      <span className="text-xl font-semibold tabular-nums text-on">
        {formatMoney(summary.total_value, currency)}
      </span>
      <span className={cn("text-xs text-on-muted", alone ? "ml-1.5" : "block")}>
        {t("queue.net")}
      </span>
    </p>
  );
  const facts = (
    <>
      <RequestFacts request={request} />
      <CheckoutAskLine request={request} />
    </>
  );

  if (alone) {
    return (
      <div className="space-y-1 px-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs text-on-muted">{kindLabel(t, request)}</p>
          {closed}
        </div>
        {amount}
        {facts}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-start gap-4 p-4 md:p-6">
      <div className="min-w-0 flex-1 basis-56 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="min-w-0 break-words text-xl font-semibold text-on">
            {requestNumber(t, request)}
          </h2>
          <span className="rounded-md bg-surface-inset px-2 py-0.5 text-xs text-on-secondary">
            {kindLabel(t, request)}
          </span>
          {closed}
        </div>
        {facts}
      </div>
      {amount}
      {children}
    </div>
  );
}

/** Partner or route and the planned day; a unit's serial number. */
function RequestFacts({ request }: { request: ApprovalRequest }) {
  const { t } = useTranslation("approvals");
  const summary = request.target_summary;
  if (!summary) return null;
  const day = summary.scheduled_date && formatDate(summary.scheduled_date);
  const scheduled =
    day &&
    (request.target_type === "purchase_order"
      ? t("queue.deliveryBy", { date: day })
      : t("queue.scheduledFor", { date: day }));
  const facts = [summary.partner_name, locationRoute(t, summary), scheduled]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      {facts && (
        <p className="break-words text-sm text-on-secondary">{facts}</p>
      )}
      {summary.serial_number && (
        <p className="flex items-center gap-1.5 text-sm text-on-secondary">
          <Barcode size={14} className="text-on-muted" />
          {t("dashboard.targetSummary.serialNumber", {
            serial: summary.serial_number,
          })}
        </p>
      )}
    </>
  );
}

function TargetLink({
  request,
  className,
}: {
  request: ApprovalRequest;
  className?: string;
}) {
  const { t } = useTranslation("approvals");
  // No link to a deleted target: it would 404.
  const path = request.target_summary
    ? targetPath(request.target_type, request.target_id)
    : null;
  if (!path) return null;
  return (
    <Link
      to={path}
      className={cn(
        buttonVariants({ variant: "outline" }),
        "gap-1.5",
        className,
      )}
    >
      <ExternalLink size={14} />
      {t(TARGET_LINK_LABELS[request.target_type])}
    </Link>
  );
}

export function RequestDetail({
  request,
  alone,
  readError,
  onRetry,
  onDecided,
}: RequestDetailProps) {
  const summary = request.target_summary;
  const currency = useDocumentCurrency(summary?.currency ?? null) ?? null;
  const open = isOpenRequest(request);
  const mine = useCanDecideOnApproval(request) && open;
  const decisionHandlers = useTargetDecision(request);
  const notice = <ApprovalDeadEndNotice subject={request} request={request} />;
  // Somebody about to sign must know the lines are missing, not absent.
  const missing = readError && (
    <InlineQueryError error={readError} onRetry={onRetry} />
  );
  const bar = open && (
    <DecisionBar
      // A note belongs to the request it was typed under.
      key={request.id}
      approval={request}
      onDecided={onDecided}
      // In reach however many lines stand above it; the phone has its own bar.
      className={
        alone
          ? undefined
          : "sticky bottom-0 border-t border-border bg-surface-card"
      }
      {...decisionHandlers}
    />
  );

  if (alone) {
    const hasLines = request.target_lines?.length || summary?.lines_count;
    return (
      <div data-testid="approval-detail" className="space-y-3">
        <RequestHeader request={request} currency={currency} alone />
        {notice}
        <Card className="p-4">
          <ApprovalRoute request={request} mine={mine} vertical />
        </Card>
        {missing}
        {Boolean(hasLines) && (
          <Card className="overflow-hidden p-0">
            <RequestLines request={request} currency={currency} stacked />
          </Card>
        )}
        <TargetLink request={request} className="w-full" />
        {bar}
      </div>
    );
  }

  return (
    <Card data-testid="approval-detail" className="overflow-clip p-0">
      <RequestHeader request={request} currency={currency}>
        <TargetLink request={request} />
      </RequestHeader>
      {request.solvable === false && (
        <div className="px-4 pb-4 md:px-6">{notice}</div>
      )}
      <ApprovalRoute
        request={request}
        mine={mine}
        className="bg-surface-inset/50 px-4 py-4 md:px-6"
      />
      {missing && <div className="px-4 pt-3 md:px-6">{missing}</div>}
      <RequestLines request={request} currency={currency} />
      {bar}
    </Card>
  );
}

/**
 * The target's own decide routes where it has them (they move the target too);
 * otherwise the generic stage endpoints.
 */
function useTargetDecision(request: ApprovalRequest) {
  const queryClient = useQueryClient();
  const adapter = targetDecisionApi[request.target_type];
  if (!adapter) return {};
  const refresh = async () => {
    await queryClient.invalidateQueries({
      queryKey: queryKeys.approvals.requests,
    });
    // Adapters bypass the mutation hooks, so refresh the notices here.
    invalidation.notifications(queryClient);
  };
  return {
    onApprove: async (approval: ApprovalRequest, notes?: string) => {
      await adapter.approve(approval.target_id, notes);
      await refresh();
    },
    onReject: async (approval: ApprovalRequest, notes: string) => {
      await adapter.reject(approval.target_id, notes);
      await refresh();
    },
  };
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
