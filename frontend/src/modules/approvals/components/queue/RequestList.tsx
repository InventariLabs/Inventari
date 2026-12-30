import { useId } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useDocumentCurrency } from "@/hooks/useDocumentCurrency";
import { cn } from "@/lib/utils";
import { formatDate, formatMoney } from "@/utils/formatters";
import type { ApprovalRequest } from "@/modules/approvals/api/approvals";
import { ApprovalBadge } from "@/modules/approvals/components/ApprovalBadge";
import { classifyStage } from "@/modules/approvals/components/ApprovalStageStepper";
import {
  mayDecide,
  useCanDecideApprovals,
} from "@/modules/approvals/hooks/useApprovalPermissions";
import { useApproverNames } from "@/modules/approvals/hooks/useApproverNames";
import {
  closedAt,
  isOpenRequest,
  kindLabel,
  requestNumber,
  requestTitle,
  sinceLabel,
} from "./queueModel";

interface RequestListProps {
  requests: ApprovalRequest[];
  /** Splits the waiting queue into the reader's own and everybody else's. */
  grouped: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function RequestList({
  requests,
  grouped,
  selectedId,
  onSelect,
}: RequestListProps) {
  const { t } = useTranslation("approvals");
  const hasGrant = useCanDecideApprovals();
  const rows = (items: ApprovalRequest[]) => (
    <ul className="divide-y divide-border">
      {items.map((request) => (
        <li key={request.id}>
          <RequestRow
            request={request}
            mine={isOpenRequest(request) && mayDecide(request, hasGrant)}
            selected={request.id === selectedId}
            onSelect={onSelect}
          />
        </li>
      ))}
    </ul>
  );

  if (!grouped) {
    return <Card className="overflow-hidden p-0">{rows(requests)}</Card>;
  }
  const mine = requests.filter((r) => mayDecide(r, hasGrant));
  const others = requests.filter((r) => !mayDecide(r, hasGrant));
  return (
    <Card className="divide-y divide-border overflow-hidden p-0">
      {mine.length > 0 && (
        <Group title={t("queue.waitingForYou")} count={mine.length}>
          {rows(mine)}
        </Group>
      )}
      {others.length > 0 && (
        <Group title={t("queue.waitingForOthers")} count={others.length}>
          {rows(others)}
        </Group>
      )}
    </Card>
  );
}

function Group({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h2
        id={id}
        className="flex justify-between gap-2 px-4 pb-1 pt-3 text-[10px] font-medium uppercase tracking-widest text-on-muted"
      >
        <span>{title}</span>
        <span aria-hidden="true">{count}</span>
      </h2>
      {children}
    </section>
  );
}

function RequestRow({
  request,
  mine,
  selected,
  onSelect,
}: {
  request: ApprovalRequest;
  mine: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation("approvals");
  const summary = request.target_summary;
  const currency = useDocumentCurrency(summary?.currency ?? null);
  const title = requestTitle(t, request);
  const number = requestNumber(t, request);
  const amount =
    summary?.total_value != null
      ? formatMoney(summary.total_value, currency ?? null)
      : summary?.lines_count
        ? t("dashboard.targetSummary.linesCount", {
            count: summary.lines_count,
          })
        : null;
  const meta = [
    number !== title ? number : null,
    kindLabel(t, request),
    request.created_by_name,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Button
      type="button"
      variant="ghost"
      size="content"
      data-testid="approval-card"
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(request.id)}
      className={cn(
        // A row of the list, not a button-shaped control.
        "flex w-full flex-col items-stretch gap-0 rounded-none border-l-2 py-3 text-left font-normal active:scale-100",
        selected
          ? "border-primary-600 bg-primary-50 hover:bg-primary-50"
          : "border-transparent",
      )}
    >
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-sm font-semibold text-on">
          {title}
        </span>
        {amount && (
          <span className="shrink-0 text-sm tabular-nums text-on">
            {amount}
          </span>
        )}
      </span>
      <span className="block truncate text-xs text-on-secondary">{meta}</span>
      <span className="mt-1.5 flex items-center justify-between gap-3">
        {isOpenRequest(request) ? (
          <>
            <StagePips request={request} />
            <Waiting request={request} mine={mine} />
          </>
        ) : (
          <>
            <ApprovalBadge status={request.status} />
            <span className="text-xs text-on-muted">
              {formatDate(closedAt(request))}
            </span>
          </>
        )}
      </span>
    </Button>
  );
}

/** One segment per stage: passed, waiting now, still to come. */
function StagePips({ request }: { request: ApprovalRequest }) {
  const { t } = useTranslation("approvals");
  const stages = request.workflow_stages ?? [];
  return (
    <span className="flex shrink-0 gap-1">
      <span className="sr-only">
        {t("dashboard.stepper.stageOfTotal", {
          current: request.current_stage,
          total: request.total_stages,
        })}
      </span>
      {stages.map((stage) => {
        const state = classifyStage(
          stage,
          request.current_stage,
          request.status,
          request.decisions,
        );
        return (
          <span
            key={stage.order}
            aria-hidden="true"
            className={cn(
              "h-1 w-4 rounded-full",
              state === "completed"
                ? "bg-success-500"
                : state === "current"
                  ? "bg-primary-600"
                  : "bg-border",
            )}
          />
        );
      })}
    </span>
  );
}

/** How long it has waited, and on whom when it is not on the reader. */
function Waiting({
  request,
  mine,
}: {
  request: ApprovalRequest;
  mine: boolean;
}) {
  const { t } = useTranslation("approvals");
  const { namesOf } = useApproverNames();
  const since = sinceLabel(t, request);
  const stage = request.workflow_stages?.find(
    (s) => s.order === request.current_stage,
  );
  const names = mine ? "" : namesOf(stage?.approver_user_ids ?? []);
  return (
    <span className="min-w-0 truncate text-xs text-on-muted">
      {names ? t("queue.with", { names, since }) : since}
    </span>
  );
}
