import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Ban, Check, Circle, CircleDot, X } from "lucide-react";

import { InlineQueryError } from "@/components/ui/QueryResult";
import { cn } from "@/lib/utils";
import { formatDate, formatTime } from "@/utils/formatters";
import type {
  ApprovalDecision,
  ApprovalRequest,
  StageDefinition,
} from "@/modules/approvals/api/approvals";
import {
  AUTO_PASSED_NOTE_PREFIX,
  classifyStage,
} from "@/modules/approvals/components/ApprovalStageStepper";
import { useApproverNames } from "@/modules/approvals/hooks/useApproverNames";
import { stageName } from "@/modules/approvals/workflowStages";
import { isOpenRequest, outcomeLabel } from "./queueModel";

type NodeState = "done" | "current" | "upcoming" | "rejected" | "withdrawn";

interface RouteNode {
  key: string;
  state: NodeState;
  title: string;
  detail?: string;
  note?: string;
}

const when = (value: string) => `${formatDate(value)}, ${formatTime(value)}`;

const signed = (
  name: string | null | undefined,
  at: string | null | undefined,
) => [name, at ? when(at) : null].filter(Boolean).join(" · ");

function decidedNode(
  t: TFunction,
  stage: StageDefinition,
  decision: ApprovalDecision | undefined,
  state: NodeState,
): RouteNode {
  const autoPassed = decision?.notes?.startsWith(AUTO_PASSED_NOTE_PREFIX);
  return {
    key: `stage-${stage.order}`,
    state,
    title: stageName(stage),
    detail: decision
      ? signed(decision.approver_name, decision.decided_at)
      : undefined,
    note: autoPassed
      ? t("request.autoPassed")
      : decision?.notes
        ? `“${decision.notes}”`
        : undefined,
  };
}

/** The stages reached, and those still ahead while the request is open. */
function stageNodes(
  t: TFunction,
  request: ApprovalRequest,
  mine: boolean,
  namesOf: (ids: readonly string[]) => string,
): RouteNode[] {
  const open = isOpenRequest(request);
  const stages = [...(request.workflow_stages ?? [])].sort(
    (a, b) => a.order - b.order,
  );
  return stages.flatMap((stage): RouteNode[] => {
    const state = classifyStage(
      stage,
      request.current_stage,
      request.status,
      request.decisions,
    );
    const decision = request.decisions.find(
      (d) => d.stage_order === stage.order,
    );
    if (state === "completed") return [decidedNode(t, stage, decision, "done")];
    if (state === "rejected") {
      return [decidedNode(t, stage, decision, "rejected")];
    }
    // A closed request reaches no further stage; one drawn would read as queued.
    if (!open) return [];
    const names = namesOf(stage.approver_user_ids);
    const current = state === "current";
    return [
      {
        key: `stage-${stage.order}`,
        state: current ? "current" : "upcoming",
        title:
          current && mine
            ? t("queue.route.yourDecision", { stage: stageName(stage) })
            : stageName(stage),
        detail:
          stage.approver_user_ids.length === 0
            ? t("queue.route.anyone")
            : names
              ? t("queue.route.waitsFor", { names })
              : t("dashboard.stepper.approversAssigned", {
                  count: stage.approver_user_ids.length,
                }),
      },
    ];
  });
}

/** Where an approval leads; nothing after a rejection, which ends the route. */
function outcomeNode(
  t: TFunction,
  request: ApprovalRequest,
  mine: boolean,
): RouteNode | null {
  if (request.status === "CANCELLED") {
    return {
      key: "outcome",
      state: "withdrawn",
      title: t("queue.route.withdrawn"),
      detail: request.cancelled_at ? when(request.cancelled_at) : undefined,
    };
  }
  if (request.status === "REJECTED") return null;
  const kind = request.target_summary?.posts_on_approval
    ? "documentPosted"
    : request.target_type;
  const title = outcomeLabel(t, kind);
  if (request.status === "APPROVED") {
    return { key: "outcome", state: "done", title };
  }
  const last = request.current_stage >= request.total_stages;
  return {
    key: "outcome",
    state: "upcoming",
    title,
    detail: t(mine && last ? "queue.route.afterYours" : "queue.route.afterAll"),
  };
}

const MARKS: Record<NodeState, { icon: typeof Check; className: string }> = {
  done: { icon: Check, className: "bg-success-100 text-on-success" },
  current: {
    icon: CircleDot,
    className: "bg-primary-100 text-on-primary ring-2 ring-primary-200",
  },
  upcoming: { icon: Circle, className: "bg-surface-inset text-on-muted" },
  rejected: { icon: X, className: "bg-red-100 text-on-danger" },
  withdrawn: { icon: Ban, className: "bg-surface-inset text-on-muted" },
};

interface ApprovalRouteProps {
  request: ApprovalRequest;
  mine: boolean;
  /** One node under the other, for a single-pane screen. */
  vertical?: boolean;
  className?: string;
}

/** Who asked, who decided, whose turn it is and what an approval will do. */
export function ApprovalRoute({
  request,
  mine,
  vertical,
  className,
}: ApprovalRouteProps) {
  const { t } = useTranslation("approvals");
  const { namesOf, error, retry } = useApproverNames();
  const outcome = outcomeNode(t, request, mine);
  const nodes: RouteNode[] = [
    {
      key: "submitted",
      state: "done",
      title: t("queue.route.submitted"),
      detail: signed(
        request.created_by_name &&
          t("dashboard.requestedBy", { name: request.created_by_name }),
        request.created_at,
      ),
    },
    ...stageNodes(t, request, mine, namesOf),
    ...(outcome ? [outcome] : []),
  ];

  return (
    <>
      <ol
        aria-label={t("dashboard.section.approvalProgress")}
        className={cn(
          vertical
            ? "space-y-3"
            : "grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-y-4",
          className,
        )}
      >
        {nodes.map((node, index) => {
          const { icon: Icon, className: mark } = MARKS[node.state];
          return (
            <li
              key={node.key}
              aria-current={node.state === "current" ? "step" : undefined}
              className={cn("min-w-0", vertical ? "flex gap-3" : "pr-3")}
            >
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex h-6 w-6 shrink-0 items-center justify-center rounded-full",
                    mark,
                  )}
                >
                  <Icon size={14} />
                </span>
                {!vertical && index < nodes.length - 1 && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "h-0.5 flex-1",
                      node.state === "done" ? "bg-success-300" : "bg-border",
                    )}
                  />
                )}
              </div>
              <div className={cn("min-w-0 break-words", !vertical && "mt-2")}>
                <p
                  className={cn(
                    "text-sm",
                    node.state === "current" ? "font-semibold" : "font-medium",
                    node.state === "upcoming" ? "text-on-secondary" : "text-on",
                  )}
                >
                  {node.title}
                </p>
                {node.detail && (
                  <p className="text-xs text-on-secondary">{node.detail}</p>
                )}
                {node.note && (
                  <p className="mt-1 text-xs text-on-secondary">{node.note}</p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {error != null && <InlineQueryError error={error} onRetry={retry} />}
    </>
  );
}
