import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { extractApiErrorCode } from "@/lib/errors";
import { useHasPermission } from "@/module-sdk";
import { NEW_PO_WORKFLOW_PATH } from "../lib/approvalWorkflow";

const WORKFLOW_MISSING = "PO_APPROVAL_WORKFLOW_MISSING";

/**
 * For the refusal "needs approval, no workflow": a reader who may configure
 * workflows gets the way to the form, not "ask your administrator". Returns
 * whether it handled the error.
 */
export function usePOConfirmRefusalToast(): (err: unknown) => boolean {
  const { t } = useTranslation("purchase_orders");
  const navigate = useNavigate();
  const canConfigure = useHasPermission("approvals:configure");

  return useCallback(
    (err: unknown) => {
      if (!canConfigure || extractApiErrorCode(err) !== WORKFLOW_MISSING) {
        return false;
      }
      toast.error(t("approvalWorkflowMissingForAdmin"), {
        action: {
          label: t("settings.workflowMissing.action"),
          onClick: () => navigate(NEW_PO_WORKFLOW_PATH),
        },
      });
      return true;
    },
    [canConfigure, navigate, t],
  );
}
