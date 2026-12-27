import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { AlertTriangle } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { useModules } from "@/contexts/ModulesContext";
import { NEW_PO_WORKFLOW_PATH } from "../lib/approvalWorkflow";
import { usePOApprovalWorkflowConfigured } from "../hooks/usePurchaseOrders";

interface POApprovalWorkflowWarningProps {
  /** The "require approval for all orders" switch is on. */
  requireAll: boolean;
  /** An approval threshold is set: orders above it need approval. */
  thresholdSet: boolean;
  /** Whether the reader may configure the requirement this warning is about. */
  canManage: boolean;
}

/**
 * Warns that approval is required but no workflow exists, so confirming is
 * refused, and links to the fix. The same hook gates the order screen's request
 * action, so the two agree; it answers without the `approvals:read` grant.
 */
export function POApprovalWorkflowWarning({
  requireAll,
  thresholdSet,
  canManage,
}: POApprovalWorkflowWarningProps) {
  const { t } = useTranslation("purchase_orders");
  const navigate = useNavigate();
  const { isModuleEnabled } = useModules();
  const approvalsEnabled = isModuleEnabled("approvals");
  const configured = usePOApprovalWorkflowConfigured();

  if ((!requireAll && !thresholdSet) || configured === true) return null;
  // Unanswered with the module on says nothing, to avoid a flickering warning.
  // With it off the query never fires, and the branch below leads to the apps
  // screen.
  if (approvalsEnabled && configured === undefined) return null;

  // With "require all" off the threshold is what requires approval, so the remedy
  // names that field.
  const thresholdOnly = !requireAll;
  const body = approvalsEnabled
    ? {
        text: canManage
          ? t(
              thresholdOnly
                ? "settings.workflowMissing.descriptionThreshold"
                : "settings.workflowMissing.description",
            )
          : t("settings.workflowMissing.descriptionReadOnly"),
        action: t("settings.workflowMissing.action"),
        to: NEW_PO_WORKFLOW_PATH,
      }
    : {
        text: canManage
          ? t(
              thresholdOnly
                ? "settings.workflowMissing.moduleDescriptionThreshold"
                : "settings.workflowMissing.moduleDescription",
            )
          : t("settings.workflowMissing.moduleDescriptionReadOnly"),
        action: t("settings.workflowMissing.moduleAction"),
        to: "/apps?module=approvals",
      };

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-amber-100 px-4 py-3 text-on-warning sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-2">
        <AlertTriangle size={18} className="mt-0.5 shrink-0" />
        <div>
          <p className="text-sm font-medium">
            {t("settings.workflowMissing.title")}
          </p>
          <p className="text-sm">{body.text}</p>
        </div>
      </div>
      {canManage && (
        <Button
          size="sm"
          className="shrink-0"
          onClick={() => navigate(body.to)}
        >
          {body.action}
        </Button>
      )}
    </div>
  );
}
