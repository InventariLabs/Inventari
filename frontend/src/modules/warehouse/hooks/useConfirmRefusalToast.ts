import { createElement, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { useHasPermission } from "@/hooks/useHasPermission";
import { extractApiError, extractApiErrorCode } from "@/lib/errors";
import { NEW_DOCUMENT_WORKFLOW_PATH } from "@/modules/warehouse/components/documentApprovalGate";
import RefusalDocuments from "@/modules/warehouse/components/RefusalDocuments";
import { refusalDocuments } from "@/modules/warehouse/lib/refusalDocuments";

const WORKFLOW_MISSING = "DOCUMENTS_APPROVAL_WORKFLOW_MISSING";
const TAX_ID_REQUIRED = "DOCUMENT_PARTNER_TAX_ID_REQUIRED";
/** Long enough to read the refusal and pick one of the links under it. */
const LINKS_TOAST_DURATION_MS = 30000;

/**
 * A toast for a refusal that offers a way out; false when this one offers none.
 * A missing approval workflow gets a way to the form for whoever may configure
 * one; a required partner tax ID opens that partner; documents standing in the
 * way are linked.
 */
export function useRefusalWayOutToast(
  partnerId?: string | null,
): (err: unknown, fallback: string) => boolean {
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
        return true;
      }
      if (partnerId && extractApiErrorCode(err) === TAX_ID_REQUIRED) {
        toast.error(extractApiError(err, fallback), {
          action: {
            label: t("receive.errors.openPartner"),
            onClick: () => navigate(`/partners?edit=${partnerId}`),
          },
        });
        return true;
      }
      const documents = refusalDocuments(err);
      if (documents.length > 0) {
        toast.error(extractApiError(err, fallback), {
          duration: LINKS_TOAST_DURATION_MS,
          description: createElement(RefusalDocuments, {
            documents,
            onOpen: (path: string) => navigate(path),
          }),
        });
        return true;
      }
      return false;
    },
    [canConfigure, navigate, partnerId, t],
  );
}

/** The toast for a refused confirmation or completion, with its way out. */
export function useConfirmRefusalToast(
  partnerId?: string | null,
): (err: unknown, fallback: string) => void {
  const offerWayOut = useRefusalWayOutToast(partnerId);

  return useCallback(
    (err: unknown, fallback: string) => {
      if (offerWayOut(err, fallback)) return;
      toast.error(extractApiError(err, fallback));
    },
    [offerWayOut],
  );
}
