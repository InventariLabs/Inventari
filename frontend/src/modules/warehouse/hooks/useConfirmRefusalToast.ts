import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { useHasPermission } from "@/hooks/useHasPermission";
import { extractApiError, extractApiErrorCode } from "@/lib/errors";
import { NEW_DOCUMENT_WORKFLOW_PATH } from "@/modules/warehouse/components/documentApprovalGate";

const WORKFLOW_MISSING = "DOCUMENTS_APPROVAL_WORKFLOW_MISSING";
const TAX_ID_REQUIRED = "DOCUMENT_PARTNER_TAX_ID_REQUIRED";

/**
 * The toast for a confirmation the server refused.
 *
 * The refusal for "this document needs an approval and no workflow exists"
 * tells the reader to ask their administrator. A person who may configure
 * workflows is that administrator, so they get the way to the form instead.
 * A partner tax ID the profile requires opens the partner whose number is
 * missing, where it is filled in.
 */
export function useConfirmRefusalToast(
  partnerId?: string | null,
): (err: unknown, fallback: string) => void {
  const { t } = useTranslation("warehouse");
  const navigate = useNavigate();
  const canConfigure = useHasPermission("approvals:configure");

  return useCallback(
    (err: unknown, fallback: string) => {
      if (canConfigure && extractApiErrorCode(err) === WORKFLOW_MISSING) {
        toast.error(t("actions.approvalNoWorkflowAdminHint"), {
          action: {
            label: t("actions.createApprovalWorkflow"),
            onClick: () => navigate(NEW_DOCUMENT_WORKFLOW_PATH),
          },
        });
        return;
      }
      if (partnerId && extractApiErrorCode(err) === TAX_ID_REQUIRED) {
        toast.error(extractApiError(err, fallback), {
          action: {
            label: t("receive.errors.openPartner"),
            onClick: () => navigate(`/partners?edit=${partnerId}`),
          },
        });
        return;
      }
      toast.error(extractApiError(err, fallback));
    },
    [canConfigure, navigate, partnerId, t],
  );
}
