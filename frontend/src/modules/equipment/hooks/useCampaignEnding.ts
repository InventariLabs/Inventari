import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { useConfirm } from "@/hooks/useConfirm";
import {
  useCancelCampaign,
  useDeleteCampaign,
} from "@/modules/equipment/hooks/useEquipment";

/**
 * Calling a campaign off and deleting a draft, each with its question, for the
 * list and for the campaign's own page. Both keep their identity between
 * renders, so a page header may hold them.
 */
export function useCampaignEnding(
  confirm: ReturnType<typeof useConfirm>["confirm"],
) {
  const { t } = useTranslation(["equipment", "common"]);
  const { mutate: cancelCampaign, isPending: isCancelPending } =
    useCancelCampaign();
  const { mutate: deleteCampaign, isPending: isDeletePending } =
    useDeleteCampaign();

  // Not the same door as completing: a campaign called off did not finish,
  // and every link already in an inbox stops working the moment it is set.
  const callOff = useCallback(
    async (campaignId: string) => {
      const ok = await confirm({
        title: t("attestation.confirm.cancelTitle"),
        message: t("attestation.confirm.cancelMessage"),
        confirmLabel: t("attestation.confirm.cancelConfirm"),
        variant: "danger",
      });
      if (ok) cancelCampaign(campaignId);
    },
    [confirm, t, cancelCampaign],
  );

  // Only a draft reaches this: nothing went out, so there is nothing to keep.
  const deleteDraft = useCallback(
    async (campaignId: string, onDeleted?: () => void) => {
      const ok = await confirm({
        title: t("attestation.confirm.deleteTitle"),
        message: t("attestation.confirm.deleteMessage"),
        confirmLabel: t("common:actions.delete"),
        variant: "danger",
      });
      if (ok) deleteCampaign(campaignId, { onSuccess: onDeleted });
    },
    [confirm, t, deleteCampaign],
  );

  return { callOff, deleteDraft, isCancelPending, isDeletePending };
}
