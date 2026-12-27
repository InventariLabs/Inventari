import { useTranslation } from "react-i18next";

import type { ApprovalWorkflow } from "@/modules/approvals/api/approvals";
import { describeWorkflowScope } from "@/modules/approvals/workflowScope";

/**
 * What the workflow holds, or would hold once on, in the switch-on dialog's
 * words; nothing for a target without a scope.
 */
export function WorkflowScopeLine({
  workflow,
}: {
  workflow: ApprovalWorkflow;
}) {
  const { t } = useTranslation("approvals");
  if (!workflow.scope) return null;
  const scope = describeWorkflowScope(t, workflow.target_type, workflow.scope);
  return (
    <p className="mt-2 text-xs text-on-secondary">
      {workflow.is_active
        ? t("workflows.scopeOn", { scope })
        : t("workflows.scopeOff", { scope })}
    </p>
  );
}
