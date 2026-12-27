import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { AlertTriangle } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { useApprovalWorkflows } from "@/modules/approvals/hooks/useApprovalWorkflows";
import { useCanReadWorkflows } from "@/modules/approvals/hooks/useApprovalPermissions";
import type { SlotDataMap } from "@/lib/moduleRegistry/slotProps";

/** Whether a document workflow exists, or whether that cannot be told yet. */
type WorkflowState = "active" | "none" | "unknown";

type ConsequenceId =
  "guarded" | "noWorkflow" | "needsWorkflow" | "workflowOnly" | "nothing";

/**
 * One sentence per combination of profile and workflow: the profile says what
 * needs approval, the workflow who approves; only a silent profile lets the
 * workflow stand in. ``null`` when the workflow is unknown and nothing asks.
 */
function consequenceId(
  workflow: WorkflowState,
  profileNamesWhat: boolean,
): ConsequenceId | null {
  if (profileNamesWhat) {
    if (workflow === "active") return "guarded";
    if (workflow === "none") return "noWorkflow";
    return "needsWorkflow";
  }
  if (workflow === "active") return "workflowOnly";
  if (workflow === "none") return "nothing";
  return null;
}

/** Literal ``t()`` calls: the i18n gate cannot follow a key map. */
function ConsequenceSentence({ id }: { id: ConsequenceId }) {
  const { t } = useTranslation("approvals");
  switch (id) {
    case "guarded":
      return <>{t("documentSetup.consequenceGuarded")}</>;
    case "noWorkflow":
      return <>{t("documentSetup.consequenceNoWorkflow")}</>;
    case "needsWorkflow":
      return <>{t("documentSetup.consequenceNeedsWorkflow")}</>;
    case "workflowOnly":
      return <>{t("documentSetup.consequenceWorkflowOnly")}</>;
    case "nothing":
      return <>{t("documentSetup.consequenceNothing")}</>;
  }
}

/**
 * Says what the approval settings do. "Require approval" with no workflow
 * refuses confirmation, so it says what is missing and links to the fix. With a
 * workflow, a configured threshold still filters; only a silent profile makes
 * every document wait.
 */
export function DocumentApprovalSetupNoticeSlot({
  data: { approvalRequested },
}: {
  data: SlotDataMap["document_approval_setup_notice"];
}) {
  const { t } = useTranslation("approvals");
  const navigate = useNavigate();
  const { data: workflows, isLoading, isError } = useApprovalWorkflows();
  const canReadWorkflows = useCanReadWorkflows();

  const hasWorkflow = (workflows ?? []).some(
    (workflow) => workflow.target_type === "document" && workflow.is_active,
  );
  // Without the grant the list is always empty; with a failed or in-flight fetch
  // too, so all mean "unknown".
  const workflowState: WorkflowState =
    isLoading || isError || !canReadWorkflows
      ? "unknown"
      : hasWorkflow
        ? "active"
        : "none";
  const consequence = consequenceId(workflowState, approvalRequested);

  // Silent while loading: a flickering warning reads as a glitch.
  const showWarning =
    approvalRequested && !hasWorkflow && !isLoading && canReadWorkflows;
  if (!showWarning && consequence === null) return null;

  return (
    <div className="space-y-4">
      {showWarning && (
        <div className="flex flex-col gap-3 rounded-xl bg-amber-100 px-4 py-3 text-on-warning sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2">
            <AlertTriangle size={18} className="mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-medium">
                {t("documentSetup.workflowMissing.title")}
              </p>
              <p className="text-sm">
                {t("documentSetup.workflowMissing.description")}
              </p>
            </div>
          </div>
          <Button
            size="sm"
            className="shrink-0"
            onClick={() =>
              navigate("/approvals/workflows?new=1&target=document")
            }
          >
            {t("documentSetup.workflowMissing.action")}
          </Button>
        </div>
      )}
      {consequence && (
        <p
          data-testid="approval-consequence"
          className="rounded-xl border border-border/60 bg-surface-inset px-4 py-3 text-sm text-on-secondary"
        >
          <ConsequenceSentence id={consequence} />
        </p>
      )}
    </div>
  );
}
