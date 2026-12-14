import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useConfirm } from "@/hooks/useConfirm";
import { extractApiError } from "@/lib/errors";
import {
  useActivatePartner,
  useDeactivatePartner,
} from "@/modules/partners/hooks/usePartners";
import type { Partner } from "@/types";

/**
 * Switch a partner off (after asking) or back on, with the outcome as a toast.
 * Render a `ConfirmDialog` with `confirmDialogProps` beside the control.
 */
export function usePartnerToggleActive() {
  const { t } = useTranslation("partners");
  const deactivate = useDeactivatePartner();
  const activate = useActivatePartner();
  const { confirm, confirmDialogProps } = useConfirm();

  const toggleActive = async (partner: Partner) => {
    if (partner.is_active) {
      const ok = await confirm({
        title: t("confirmDeactivateTitle"),
        message: t("confirmDeactivate", { name: partner.name }),
        variant: "danger",
        confirmLabel: t("actions.deactivate"),
      });
      if (!ok) return;
      deactivate.mutate(partner.id, {
        onSuccess: () => toast.success(t("toasts.deactivated")),
        onError: (err) =>
          toast.error(extractApiError(err, t("errors.deactivateFailed"))),
      });
    } else {
      activate.mutate(partner.id, {
        onSuccess: () => toast.success(t("toasts.activated")),
        onError: (err) =>
          toast.error(extractApiError(err, t("errors.activateFailed"))),
      });
    }
  };

  return { toggleActive, confirmDialogProps };
}
