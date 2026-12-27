import { useTranslation } from "react-i18next";

import type { ApprovalWorkflow } from "@/modules/approvals/api/approvals";
import { describeRequesters } from "@/modules/approvals/workflowRequesters";

/** Shown on or off; the switch-on dialog repeats the same sentence. */
export function WorkflowRequestersLine({
  workflow,
}: {
  workflow: ApprovalWorkflow;
}) {
  const { t } = useTranslation("approvals");
  return (
    <p
      data-testid={`workflow-requesters-${workflow.id}`}
      className="mt-1 text-xs text-on-secondary"
    >
      {describeRequesters(t, workflow)}
    </p>
  );
}
