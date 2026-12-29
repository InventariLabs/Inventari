import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Link } from "react-router-dom";
import { SearchX, Workflow as WorkflowIcon } from "lucide-react";

import { buttonVariants } from "@/components/ui/Button";
import { DynamicIcon } from "@/components/ui/DynamicIcon";
import { OPEN_APPROVAL_STATES } from "@/modules/approvals/approvalStates";
import {
  useCanConfigureWorkflows,
  useCanReadWorkflows,
} from "@/modules/approvals/hooks/useApprovalPermissions";
import { useApprovalWorkflows } from "@/modules/approvals/hooks/useApprovalWorkflows";
import { EmptyState } from "@/module-sdk";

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
export function QueueEmptyState({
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
  const waitingTab = statusFilter === OPEN_APPROVAL_STATES;
  if (nothingCanArrive && (waitingTab || !statusFilter)) {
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
      {waitingTab && (
        <p className="mt-1 max-w-md text-sm text-on-muted">
          {canDecide
            ? t("dashboard.emptyHint")
            : t("dashboard.emptyNoDecideHint")}
        </p>
      )}
    </div>
  );
}
