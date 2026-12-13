import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { Button } from "@/components/ui/Button";
import {
  executionHintKey,
  NEW_DOCUMENT_WORKFLOW_PATH,
  type ApprovalGate,
} from "@/modules/warehouse/components/documentApprovalGate";

/**
 * Says on the card why execution is closed while approval is required and no
 * request is open — the disabled buttons carry the same words only as a hover
 * title, which a phone never shows. Where no workflow exists and the reader
 * may add one, the card leads to the form that does.
 */
export function ApprovalRequiredNotice({ gate }: { gate: ApprovalGate }) {
  const { t } = useTranslation("warehouse");
  const navigate = useNavigate();
  const key = gate.approvalRequiredNoRequest
    ? executionHintKey(gate)
    : undefined;
  if (!key) return null;
  return (
    <div
      data-testid="approval-required-notice"
      className="flex flex-col gap-3 rounded-xl border border-border/60 bg-surface-inset px-4 py-3 text-sm text-on-secondary sm:flex-row sm:items-center sm:justify-between"
    >
      <p>{t(key)}</p>
      {gate.approvalWorkflowMissing && gate.canConfigureApprovals && (
        <Button
          size="sm"
          variant="outline"
          className="shrink-0"
          onClick={() => navigate(NEW_DOCUMENT_WORKFLOW_PATH)}
        >
          {t("actions.createApprovalWorkflow")}
        </Button>
      )}
    </div>
  );
}
