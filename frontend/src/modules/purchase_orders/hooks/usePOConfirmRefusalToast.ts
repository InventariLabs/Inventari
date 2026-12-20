import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { extractApiErrorCode } from "@/lib/errors";
import { useHasPermission } from "@/module-sdk";
import { NEW_PO_WORKFLOW_PATH } from "../lib/approvalWorkflow";

const WORKFLOW_MISSING = "PO_APPROVAL_WORKFLOW_MISSING";

/**
 * The one refused confirm that has somewhere else to go.
 *
 * The server's refusal for "this order needs an approval and no workflow
 * exists" tells the reader to ask their administrator. A person who may
 * configure workflows is that administrator, so they get the way to the
 * Create workflow form instead of a sentence sending them to themselves.
 *
 * Returns whether it took the refusal; any other one is the dialog's to say.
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
